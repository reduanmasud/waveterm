// frontend/app/view/term/wave-remote-context.test.ts
import { describe, expect, it } from "vitest";
import { buildClaudeMd } from "./wave-remote-context";

describe("buildClaudeMd", () => {
    it("fills user and host into ssh command pattern", () => {
        const md = buildClaudeMd({ user: "root", host: "107.172.131.68", uname: "Linux", shell: "bash", wshEnabled: false });
        expect(md).toContain("ssh -o StrictHostKeyChecking=no root@107.172.131.68");
    });

    it("includes uname and shell in header", () => {
        const md = buildClaudeMd({ user: "ubuntu", host: "10.0.0.1", uname: "Ubuntu 22.04", shell: "zsh", wshEnabled: false });
        expect(md).toContain("uname: Ubuntu 22.04");
        expect(md).toContain("Shell: zsh");
    });

    it("marks wsh available when wshEnabled is true", () => {
        const md = buildClaudeMd({ user: "root", host: "host", uname: "Linux", shell: "bash", wshEnabled: true });
        expect(md).toContain("wsh available: yes");
        expect(md).toContain("wsh —");
    });

    it("marks wsh unavailable and omits tool list when wshEnabled is false", () => {
        const md = buildClaudeMd({ user: "root", host: "host", uname: "Linux", shell: "bash", wshEnabled: false });
        expect(md).toContain("wsh available: no");
        expect(md).not.toContain("wai —");
    });

    it("includes sed chunking instructions for large files", () => {
        const md = buildClaudeMd({ user: "root", host: "host", uname: "Linux", shell: "bash", wshEnabled: false });
        expect(md).toContain("sed -n '1,200p'");
        expect(md).toContain("wc -l");
    });

    it("includes no-pager instruction", () => {
        const md = buildClaudeMd({ user: "root", host: "host", uname: "Linux", shell: "bash", wshEnabled: false });
        expect(md).toContain("--no-pager");
    });
});
