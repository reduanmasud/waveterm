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
const StartStreamTimeout = 15000;  // ms to wait for AI to begin streaming
const FinishStreamTimeout = 120000; // ms total safety timeout for a single response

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
        const aiModel = WaveAIModel.getInstance();
        try {
            // Start a fresh chat session so the agent has clean context
            await RpcApi.WaveAIAddContextCommand(TabRpcClient, { newchat: true }).catch(() => {});

            // Wait for any in-progress streaming to clear after the chat reset
            if (globalStore.get(aiModel.isAIStreaming)) {
                await new Promise<void>((resolve) => {
                    const unsub = globalStore.sub(aiModel.isAIStreaming, () => {
                        if (!globalStore.get(aiModel.isAIStreaming)) { unsub(); resolve(); }
                    });
                    setTimeout(resolve, 1500);
                });
            }

            // Build a single initial message: system prompt + optional remote cwd + task
            let initialMsg = SystemPrompt + "\n\n";
            if (remoteCwd) {
                initialMsg += `Remote server current working directory: ${remoteCwd}\n\n`;
            }
            initialMsg += `New task on this server: ${initialTask}\n\nStart by thinking about what you need to discover first, then run your first command.`;

            await RpcApi.WaveAIAddContextCommand(TabRpcClient, { text: initialMsg, submit: true });

            while (this.state !== "stopped" && this.iteration < MaxIterations) {
                this.iteration++;
                dlog(`[agent] iteration ${this.iteration}`);

                this.setState("waiting-ai");
                const aiText = await this.waitForAIResponse();
                if (globalStore.get(this.stateAtom) === "stopped") return;

                dlog(`[agent] AI response (${aiText.length} chars): ${aiText.slice(0, 200)}`);

                const cmd = this.extractCommand(aiText);
                if (!cmd) {
                    dlog("[agent] no command found — task complete");
                    this.setState("idle");
                    return;
                }

                this.setState("running-cmd");
                dlog(`[agent] running: ${cmd}`);
                const { exitCode, startLine } = await this.runCommand(cmd);
                if (globalStore.get(this.stateAtom) === "stopped") return;

                const output = this.captureOutput(startLine);
                dlog(`[agent] output (${output.length} chars)`);

                this.setState("sending");
                const exitStatus = exitCode === 0 ? "success" : `failed (exit code ${exitCode})`;
                const contextText = `Command ran: \`${cmd}\` — ${exitStatus}\n\nOutput:\n\`\`\`\n${output || "(no output)"}\n\`\`\`\n\nWhat did you learn from this? What should you explore next?`;
                await RpcApi.WaveAIAddContextCommand(TabRpcClient, { text: contextText, submit: true });
            }

            if (this.iteration >= MaxIterations) {
                await RpcApi.WaveAIAddContextCommand(TabRpcClient, {
                    text: "(Agent safety limit reached — stopping loop.)",
                    submit: false,
                }).catch(() => {});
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

    // Uses isAIStreaming jotai atom (set by the AI panel's useEffect) instead of polling
    // the plain useChatStatus property, which can be stale between React renders.
    private waitForAIResponse(): Promise<string> {
        const aiModel = WaveAIModel.getInstance();

        return new Promise<string>((resolve) => {
            let hasStarted = false;
            let resolved = false;

            const fetchAndResolve = async () => {
                if (resolved) return;
                resolved = true;
                streamSub();
                clearTimeout(startTimer);
                clearTimeout(safetyTimer);

                // Brief wait to let the final chunk land in the backend store
                await new Promise<void>((r) => setTimeout(r, 200));

                const chatId = globalStore.get(aiModel.chatId);
                if (!chatId) { resolve(""); return; }
                try {
                    const messages = await aiModel.reloadChatFromBackend(chatId);
                    const last = [...messages].reverse().find((m: any) => m.role === "assistant");
                    if (!last) { resolve(""); return; }
                    const text = ((last as any).parts ?? [])
                        .filter((p: any) => p.type === "text")
                        .map((p: any) => p.text ?? "")
                        .join("\n");
                    resolve(text);
                } catch (e) {
                    console.error("[wave-agent] failed to fetch AI messages", e);
                    resolve("");
                }
            };

            const streamSub = globalStore.sub(aiModel.isAIStreaming, () => {
                if (this.state === "stopped") { fetchAndResolve(); return; }
                const streaming = globalStore.get(aiModel.isAIStreaming);
                if (streaming) {
                    hasStarted = true;
                    clearTimeout(startTimer);
                } else if (hasStarted) {
                    fetchAndResolve();
                }
            });

            // Handle case where AI was already streaming when we subscribed
            if (globalStore.get(aiModel.isAIStreaming)) {
                hasStarted = true;
            }

            // If streaming hasn't started in StartStreamTimeout, give up on this iteration
            const startTimer = setTimeout(() => {
                if (!hasStarted && !resolved) {
                    dlog("[agent] timeout waiting for AI to start streaming");
                    fetchAndResolve();
                }
            }, StartStreamTimeout);

            // Hard safety cap — resolve no matter what
            const safetyTimer = setTimeout(() => {
                if (!resolved) {
                    dlog("[agent] safety timeout waiting for AI response");
                    fetchAndResolve();
                }
            }, FinishStreamTimeout);
        });
    }

    private extractCommand(text: string): string | null {
        // Match fenced code blocks with any common shell language tag, or no tag at all
        const fenced = text.match(/```(?:bash|sh|shell|console|zsh|fish)?\n([\s\S]*?)```/);
        if (fenced) {
            const cmd = fenced[1].trim();
            return cmd.split("\n")[0].trim() || null;
        }
        // Fallback: line starting with $
        for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
            if (line.startsWith("$ ")) return line.slice(2).trim();
        }
        return null;
    }

    private runCommand(cmd: string): Promise<{ exitCode: number; startLine: number }> {
        return new Promise((resolve) => {
            this.pendingCommandResolve = (exitCode, startLine) => resolve({ exitCode, startLine });
            RpcApi.ControllerInputCommand(TabRpcClient, {
                blockid: this.blockId,
                inputdata64: stringToBase64(cmd + "\n"),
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
        return lines.join("\n").replace(AnsiStripRegex, "").trim();
    }
}
