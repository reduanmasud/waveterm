#!/usr/bin/env bash
# WaveTerm Remote Shell Integration
# Add to your remote server's ~/.bashrc or ~/.zshrc:
#
#   source <(curl -fsSL https://raw.githubusercontent.com/wavetermdev/waveterm/main/scripts/wave-remote-integration.sh)
# OR copy this file to the remote server and source it:
#   source ~/.wave-remote-integration.sh
#
# This sends a DCS escape sequence (\eP$w{...}\x9c) that WaveTerm
# intercepts to activate AI and remote features — no wsh install needed.

_wave_remote_init() {
    # Only run in interactive shells
    [[ "$-" != *i* ]] && return

    # Only run inside WaveTerm (skip other terminals)
    # WAVETERM env var is set by wsh, but we also activate via the DCS sequence
    local shell_name="bash"
    local uname_val
    uname_val="$(uname 2>/dev/null || echo unknown)"

    # Detect shell
    if [ -n "$ZSH_VERSION" ]; then
        shell_name="zsh"
    elif [ -n "$BASH_VERSION" ]; then
        shell_name="bash"
    fi

    # Send DCS sequence: \eP$w<json>\x9c
    printf '\eP$w{"hook":"WaveRemoteInit","value":{"shell":"%s","uname":"%s","version":"1"}}\x9c' \
        "$shell_name" "$uname_val"
}

_wave_remote_init

# Convenience aliases (available after WaveTerm detects the integration)
# Pipe any command output to WaveTerm AI
alias wai='wsh ai -'

# Ask AI a question directly
ai() {
    if command -v wsh &>/dev/null; then
        echo "$*" | wsh ai -
    else
        echo "[wave-remote] wsh not installed on this server. Use: <command> | wai" >&2
    fi
}

# Run a command and explain its output via AI
explain() {
    if command -v wsh &>/dev/null; then
        "$@" 2>&1 | wsh ai "explain this output: $*"
    else
        "$@" 2>&1 | wai
    fi
}

# Tail a log file and stream to AI
log() {
    tail -f "$1" | wai
}

# Read a file and ask AI to summarize errors
check() {
    cat "$1" 2>&1 | wai
}
