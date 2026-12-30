#!/usr/bin/env python3
"""
Shared PreToolUse (Antigravity) / BeforeTool (Gemini CLI) security guard hook.

Blocks high-confidence secret leaks in file writes/edits and catastrophic shell
commands before execution. Communicates strictly via JSON on stdout.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import PurePosixPath

# High-confidence secret patterns designed to avoid false positives on normal code.
SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Private key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----")),
    ("AWS Access Key ID", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub personal access token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36}\b")),
    ("GitHub fine-grained token", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}\b")),
    ("Anthropic API key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b")),
    ("OpenAI API key", re.compile(r"\bsk-proj-[A-Za-z0-9_-]{20,}\b")),
    ("Stripe live secret key", re.compile(r"\bsk_live_[0-9A-Za-z]{20,}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("Slack token", re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}\b")),
]

# Shell commands that are unconditionally blocked.
DENY_SHELL_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "Destructive rm targeting root or home directory",
        re.compile(
            r"\brm\s+(?:-[a-zA-Z]*[rf][a-zA-Z]*\s+)*-[a-zA-Z]*[rf][a-zA-Z]*\s+(?:/(?:\s|$|\*)|~(?:/|\s|$)|\$HOME(?:/|\s|$))"
        ),
    ),
    (
        "Force push to main/master branch",
        re.compile(
            r"\bgit\s+push\b[^\n]*(?:--force(?!-with-lease)|-f\b)[^\n]*\b(?:main|master)\b"
            r"|\bgit\s+push\b[^\n]*\b(?:main|master)\b[^\n]*(?:--force(?!-with-lease)|-f\b)"
        ),
    ),
    (
        "Force-adding gitignored secret files (.env / *.key / *.pem)",
        re.compile(r"\bgit\s+add\b[^\n]*(?:-f|--force)\b[^\n]*(?:\.env(?:\.local)?|\.(?:key|pem)\b)"),
    ),
]

# Risky shell commands that should require explicit user confirmation (ask in Antigravity, deny in Gemini CLI).
ASK_SHELL_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "Piping remote script directly into a shell",
        re.compile(r"\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b"),
    ),
]

# Local gitignored env files where developers legitimately store local secrets, plus this guard script itself.
EXEMPT_FILENAMES = {
    ".env",
    ".env.local",
    ".env.development.local",
    ".env.test.local",
    "security-guard.py",
}


def emit(payload: dict) -> None:
    """Write strict JSON response to stdout and exit 0."""
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.exit(0)


def is_exempt_file(path: str) -> bool:
    if not path:
        return False
    name = PurePosixPath(path.replace("\\", "/")).name
    return name in EXEMPT_FILENAMES


def check_text_for_secrets(text: str, target_path: str) -> str | None:
    if not text or is_exempt_file(target_path):
        return None
    for label, pattern in SECRET_PATTERNS:
        if pattern.search(text):
            return f"Blocked by security-guard: detected possible {label} in {target_path or 'file write'}. Use environment variables or a secret manager instead."
    return None


def check_shell_command(command: str, mode: str) -> dict | None:
    if not command:
        return None
    for label, pattern in DENY_SHELL_PATTERNS:
        if pattern.search(command):
            return {
                "decision": "deny",
                "reason": f"Blocked by security-guard: {label}.",
            }
    for label, pattern in ASK_SHELL_PATTERNS:
        if pattern.search(command):
            if mode == "--antigravity":
                return {
                    "decision": "ask",
                    "reason": f"Security confirmation required: {label}.",
                }
            return {
                "decision": "deny",
                "reason": f"Blocked by security-guard: {label}. Inspect the script before executing.",
            }
    return None


def extract_tool_call(data: dict, mode: str) -> tuple[str, dict]:
    """Normalize tool name and args across Antigravity PreToolUse and Gemini CLI BeforeTool."""
    if mode == "--gemini-cli" or "tool_name" in data:
        return str(data.get("tool_name", "")), data.get("tool_input") or {}
    tool_call = data.get("toolCall") or {}
    return str(tool_call.get("name", "")), tool_call.get("args") or {}


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "--antigravity"
    raw = sys.stdin.read()
    if not raw.strip():
        emit({"decision": "allow"})

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        sys.stderr.write(f"security-guard: invalid JSON input: {exc}\n")
        emit({"decision": "allow"})

    tool_name, args = extract_tool_call(data, mode)

    # 1. Shell command checks
    if tool_name in ("run_command", "run_shell_command"):
        command = str(args.get("CommandLine") or args.get("command") or "")
        verdict = check_shell_command(command, mode)
        if verdict:
            emit(verdict)
        emit({"decision": "allow"})

    # 2. File write / edit secret checks
    target_path = str(args.get("TargetFile") or args.get("file_path") or "")
    contents: list[str] = []

    if tool_name == "write_to_file":
        contents.append(str(args.get("CodeContent") or ""))
    elif tool_name == "replace_file_content":
        contents.append(str(args.get("ReplacementContent") or ""))
    elif tool_name == "multi_replace_file_content":
        for chunk in args.get("ReplacementChunks") or []:
            if isinstance(chunk, dict):
                contents.append(str(chunk.get("ReplacementContent") or ""))
    elif tool_name == "write_file":
        contents.append(str(args.get("content") or ""))
    elif tool_name == "replace":
        contents.append(str(args.get("new_string") or ""))

    for text in contents:
        reason = check_text_for_secrets(text, target_path)
        if reason:
            emit({"decision": "deny", "reason": reason})

    emit({"decision": "allow"})


if __name__ == "__main__":
    main()
