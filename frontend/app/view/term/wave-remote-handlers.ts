// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// WaveTerm Remote Shell Integration
// Handles DCS escape sequences sent from remote shells to activate WaveTerm features
// without requiring wsh installation on the remote server.
//
// Protocol: \eP$w<json-payload>\x9c
// Example:  \eP$w{"hook":"WaveRemoteInit","value":{"shell":"bash","uname":"Linux","version":"1"}}\x9c
//
// Add to remote .bashrc / .zshrc:
//   [[ "$-" == *i* ]] && printf '\eP$w{"hook":"WaveRemoteInit","value":{"shell":"bash","uname":"'$(uname)'","version":"1"}}\x9c'

import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { globalStore, WOS } from "@/store/global";
import { fireAndForget } from "@/util/util";
import debug from "debug";
import type { TermWrap } from "./termwrap";

const dlog = debug("wave:wave-remote");

export type WaveRemoteStatus = "active" | null;

type WaveRemoteInitPayload = {
    hook: string;
    value: {
        shell?: string;
        uname?: string;
        version?: string;
    };
};

export function handleWaveDcsCommand(data: string, blockId: string, loaded: boolean, termWrap: TermWrap): boolean {
    if (!data || data.length === 0) {
        return true;
    }

    let parsed: WaveRemoteInitPayload;
    try {
        parsed = JSON.parse(data);
    } catch (e) {
        console.error("[wave-remote] failed to parse DCS payload:", e);
        return true;
    }

    if (parsed.hook !== "WaveRemoteInit") {
        return true;
    }

    dlog("wave-remote init received", parsed.value);

    globalStore.set(termWrap.waveRemoteActiveAtom, "active");

    const rtInfo: Record<string, any> = {
        "shell:remote-integration": "wave",
        "shell:state": "ready",
    };
    if (parsed.value?.shell) {
        rtInfo["shell:type"] = parsed.value.shell;
    }
    if (parsed.value?.uname) {
        rtInfo["shell:uname"] = parsed.value.uname;
    }
    if (parsed.value?.version) {
        rtInfo["shell:remote-version"] = parsed.value.version;
    }

    setTimeout(() => {
        fireAndForget(async () => {
            await RpcApi.SetRTInfoCommand(TabRpcClient, {
                oref: WOS.makeORef("block", blockId),
                data: rtInfo,
            }).catch((e) => console.log("[wave-remote] error setting RT info", e));
        });
    }, 0);

    return true;
}
