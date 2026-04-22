// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// WaveAgentLoop — two-way agentic loop between AI panel and remote terminal.
// AI suggests a command → terminal runs it → output is captured → sent back to AI → repeat.

import { WaveAIModel } from "@/app/aipanel/waveai-model";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { globalStore } from "@/store/global";
import { fireAndForget, stringToBase64 } from "@/util/util";
import debug from "debug";
import * as jotai from "jotai";
import { registerCommandDoneHandler } from "./osc-handlers";
import type { TermWrap } from "./termwrap";

const dlog = debug("wave:wave-agent");

const MaxIterations = 30;
const AnsiStripRegex = /\x1b\[[0-9;]*[a-zA-Z]|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const MaxOutputLines = 200;

export type AgentState = "idle" | "sending" | "waiting-ai" | "running-cmd" | "stopped";

const SystemPrompt = `You are an autonomous agent with full access to a remote Linux server terminal.

Your job is to THINK and EXPLORE — not just execute. Before running any command, reason about what you need to discover and why. Build your understanding step by step.

How to behave:
- Start by thinking about the task: what do you need to find out first?
- Run discovery commands to understand the environment before diving deep.
- Read config files, logs, and process lists as needed.
- Adapt based on what you find — if something is unexpected, investigate it.
- Each response: briefly explain your reasoning, then give ONE command in a \`\`\`bash block.
- After seeing output, decide what to explore next based on what you learned.
- When you have fully answered the task, give a thorough summary — NO code block at the end.

Example for "read nginx config":
1. Think: "I need to find where nginx is installed and its config location."
2. Run: which nginx
3. See output → Run: nginx -t (validate config and show path)
4. See path → Run: cat /etc/nginx/nginx.conf
5. See includes → Run: ls /etc/nginx/conf.d/
6. Read each relevant config file
7. Check logs: tail /var/log/nginx/error.log
8. Summarize findings with no code block

Always reason before each command. Never skip discovery steps.`;

const InitialContextPrompt = (task: string) =>
    `New task on this server: ${task}\n\nStart by thinking about what you need to discover first, then run your first command.`;

export class WaveAgentLoop {
    blockId: string;
    termWrap: TermWrap;
    stateAtom: jotai.PrimitiveAtom<AgentState>;
    private iteration: number = 0;
    private unsubscribers: (() => void)[] = [];
    private pendingCommandResolve: ((exitCode: number, startLine: number) => void) | null = null;

    constructor(blockId: string, termWrap: TermWrap) {
        this.blockId = blockId;
        this.termWrap = termWrap;
        this.stateAtom = jotai.atom<AgentState>("idle");
    }

    get state(): AgentState {
        return globalStore.get(this.stateAtom);
    }

    private setState(s: AgentState): void {
        globalStore.set(this.stateAtom, s);
    }

    start(initialTask: string, remoteCwd?: string | null): void {
        if (this.state !== "idle" && this.state !== "stopped") return;
        this.iteration = 0;
        this.setState("sending");

        // Register command-done handler
        const unsub = registerCommandDoneHandler(this.blockId, (_, exitCode, startLine) => {
            this.pendingCommandResolve?.(exitCode, startLine);
            this.pendingCommandResolve = null;
        });
        this.unsubscribers.push(unsub);

        fireAndForget(() => this.runLoop(initialTask, remoteCwd ?? null));
    }

    stop(): void {
        this.setState("stopped");
        this.pendingCommandResolve = null;
        for (const unsub of this.unsubscribers) unsub();
        this.unsubscribers = [];
        WaveAIModel.getInstance().useChatStop?.();
    }

    dispose(): void {
        this.stop();
    }

    private async runLoop(initialTask: string, remoteCwd: string | null): Promise<void> {
        try {
            // Send system prompt then initial task as separate messages for cleaner context
            await this.sendToAI(SystemPrompt, false);
            if (remoteCwd) {
                await this.sendToAI(`Remote server current working directory: ${remoteCwd}`, false);
            }
            await this.sendToAI(InitialContextPrompt(initialTask), true);

            while (this.state !== "stopped" && this.iteration < MaxIterations) {
                this.iteration++;
                dlog(`[agent] iteration ${this.iteration}`);

                // Wait for AI to finish streaming
                this.setState("waiting-ai");
                const aiText = await this.waitForAIResponse();
                if (globalStore.get(this.stateAtom) === "stopped") return;

                dlog(`[agent] AI response: ${aiText.slice(0, 200)}`);

                // Extract command from AI response
                const cmd = this.extractCommand(aiText);
                if (!cmd) {
                    dlog("[agent] no command found — task complete");
                    this.setState("idle");
                    return;
                }

                // Run the command in the terminal
                this.setState("running-cmd");
                dlog(`[agent] running: ${cmd}`);
                const { exitCode, startLine } = await this.runCommand(cmd);
                if (globalStore.get(this.stateAtom) === "stopped") return;

                // Capture output from terminal buffer
                const output = this.captureOutput(startLine);
                dlog(`[agent] output (${output.length} chars)`);

                // Send output back to AI with rich context
                this.setState("sending");
                const status = exitCode === 0 ? "success" : `failed (exit code ${exitCode})`;
                const contextText = `Command ran: \`${cmd}\` — ${status}\n\nOutput:\n\`\`\`\n${output || "(no output)"}\n\`\`\`\n\nWhat did you learn from this? What should you explore next?`;
                await this.sendToAI(contextText, true);
            }

            if (this.iteration >= MaxIterations) {
                await this.sendToAI("(Agent safety limit reached — stopping loop.)", false);
            }
            this.setState("idle");
        } catch (e) {
            console.error("[wave-agent] loop error", e);
            this.setState("idle");
        } finally {
            for (const unsub of this.unsubscribers) unsub();
            this.unsubscribers = [];
        }
    }

    private async sendToAI(text: string, submit: boolean): Promise<void> {
        await RpcApi.WaveAIAddContextCommand(TabRpcClient, { text, submit }).catch((e) =>
            console.error("[wave-agent] WaveAIAddContextCommand error", e)
        );
    }

    private async waitForAIResponse(): Promise<string> {
        const aiModel = WaveAIModel.getInstance();

        // Poll until streaming starts then finishes
        await new Promise<void>((resolve) => {
            const checkStart = () => {
                if (globalStore.get(this.stateAtom) === "stopped") { resolve(); return; }
                if (aiModel.useChatStatus === "streaming" || aiModel.useChatStatus === "submitted") {
                    resolve();
                } else {
                    setTimeout(checkStart, 100);
                }
            };
            setTimeout(checkStart, 200);
        });

        await new Promise<void>((resolve) => {
            const checkDone = () => {
                if (globalStore.get(this.stateAtom) === "stopped") { resolve(); return; }
                if (aiModel.useChatStatus === "ready" || aiModel.useChatStatus === "error") {
                    resolve();
                } else {
                    setTimeout(checkDone, 200);
                }
            };
            setTimeout(checkDone, 200);
        });

        // Fetch latest messages and get last assistant message text
        const chatId = globalStore.get(aiModel.chatId);
        if (!chatId) return "";
        try {
            const messages = await aiModel.reloadChatFromBackend(chatId);
            const last = [...messages].reverse().find((m) => m.role === "assistant");
            if (!last) return "";
            return last.parts
                .filter((p: any) => p.type === "text")
                .map((p: any) => p.text ?? "")
                .join("\n");
        } catch (e) {
            console.error("[wave-agent] failed to fetch AI messages", e);
            return "";
        }
    }

    private extractCommand(text: string): string | null {
        // Match ```bash ... ``` or ``` ... ```
        const fenced = text.match(/```(?:bash|sh)?\n([\s\S]*?)```/);
        if (fenced) {
            const cmd = fenced[1].trim();
            // Take only the first line if multi-line
            return cmd.split("\n")[0].trim() || null;
        }
        // Fallback: line starting with $ or a plain single-word command
        const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
            if (line.startsWith("$ ")) return line.slice(2).trim();
        }
        return null;
    }

    private runCommand(cmd: string): Promise<{ exitCode: number; startLine: number }> {
        return new Promise((resolve) => {
            this.pendingCommandResolve = (exitCode, startLine) => resolve({ exitCode, startLine });
            const b64 = stringToBase64(cmd + "\n");
            RpcApi.ControllerInputCommand(TabRpcClient, {
                blockid: this.blockId,
                inputdata64: b64,
            }).catch((e) => {
                console.error("[wave-agent] ControllerInputCommand error", e);
                this.pendingCommandResolve = null;
                resolve({ exitCode: -1, startLine: 0 });
            });
        });
    }

    private captureOutput(startLine: number): string {
        const buf = this.termWrap?.terminal?.buffer?.active;
        if (!buf) return "";
        const endLine = buf.length;
        const lines: string[] = [];
        const from = Math.max(startLine, endLine - MaxOutputLines);
        for (let i = from; i < endLine; i++) {
            const line = buf.getLine(i);
            if (line) lines.push(line.translateToString(true));
        }
        return lines
            .join("\n")
            .replace(AnsiStripRegex, "")
            .trim();
    }
}
