// frontend/app/view/term/wave-remote-context.ts
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

export type RemoteContextParams = {
    user: string;
    host: string;
    uname: string;
    shell: string;
    wshEnabled: boolean;
};

export function buildClaudeMd(params: RemoteContextParams): string {
    const { user, host, uname, shell, wshEnabled } = params;
    const target = `${user}@${host}`;

    const wshStatus = wshEnabled ? "yes" : "no";
    const toolsSection = wshEnabled
        ? `## Available Tools on the Remote Server
- wsh — WaveTerm helper (file ops, AI integration)
- wai — pipe output to WaveTerm AI: cmd | wai
- ai "question" — ask AI directly
- explain cmd args — run command and explain its output
- log /path/to/file — tail and stream log to AI

`
        : "";

    return `# Remote SSH Context — ${target}

You are Claude Code running on macOS, but your task is to operate on a remote
Linux server via SSH. Every action targeting the remote server must go through
the SSH patterns below.

## Remote Server
- Host: ${target}
- OS: Linux (uname: ${uname})
- Shell: ${shell}
- wsh available: ${wshStatus}

## Running Commands
ALL commands must run on the remote server. Use SSH for every bash call:

    ssh -o StrictHostKeyChecking=no ${target} "your command"

Use absolute paths — each SSH call is a fresh session, so cd does not persist:

    # WRONG
    ssh ${host} "cd /etc/nginx"
    ssh ${host} "cat nginx.conf"   (runs in home dir, not /etc/nginx)

    # CORRECT
    ssh ${host} "cat /etc/nginx/nginx.conf"

For multi-step logic, chain in one call:

    ssh ${host} "cd /etc/nginx && cat nginx.conf"

## NEVER Use Interactive Commands
These will hang or break over SSH — never use them:
vim, nano, less, more, top, htop, ftp, sftp, mysql (interactive), psql (interactive)

Use non-interactive alternatives instead:
- Read files: sed -n (see below)
- Paginated git output: ssh ${host} "git --no-pager log"
- Database queries: ssh ${host} "mysql -e 'SELECT ...' dbname"

## Avoid Paginated Output
Always suppress pagers to prevent output hanging:

    ssh ${host} "git --no-pager diff"
    ssh ${host} "git --no-pager log --oneline -20"
    ssh ${host} "GIT_PAGER=cat git log"

## Reading Remote Files
Do NOT use the Read tool — it reads your local Mac filesystem.

First check line count:

    ssh ${host} "wc -l /path/to/file"

For files <= 200 lines, read in one call:

    ssh ${host} "cat /path/to/file"

For larger files, read in 200-line sections using sed:

    ssh ${host} "sed -n '1,200p' /path/to/file"
    ssh ${host} "sed -n '201,400p' /path/to/file"

Stop reading once you have what you need — do not dump the entire file.

## Writing Remote Files
Do NOT use Write or Edit tools — they write to your local Mac filesystem.
Use the Bash tool with a heredoc:

    ssh ${host} 'tee /path/to/file' << 'EOF'
    file content here
    EOF

For small targeted edits, use sed:

    ssh ${host} "sed -i 's/old/new/g' /path/to/file"

## Secret Handling
Never echo or print secrets in plaintext.
Compute secrets via commands and pass inline:

    ssh ${host} "export API_KEY=\\$(cat /etc/secrets/api_key) && ./deploy.sh"

${toolsSection}## Rules Summary
1. Every bash command: ssh ${target} "..."
2. Absolute paths always — never rely on cd persisting between SSH calls
3. No interactive commands — use non-interactive flags/alternatives
4. No pagers — use --no-pager or pipe through cat
5. Large files: wc -l first, then sed -n in 200-line chunks
6. Never use Read/Write/Edit tools for remote paths
7. Never print secrets in plaintext
`;
}
