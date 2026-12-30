#!/usr/bin/env bash
# Shared SessionStart hook for Antigravity (.agents/hooks.json) and Gemini CLI (.gemini/settings.json).
# Creates tasks/todo.md and tasks/lessons.md if tasks/ does not exist, and outputs strict JSON on stdout.

set -euo pipefail

MODE="${1:---antigravity}"

# Read stdin payload without blocking if none is provided
STDIN_PAYLOAD=""
if [ ! -t 0 ]; then
  STDIN_PAYLOAD="$(cat || true)"
fi

# Resolve project directory:
# 1. Explicit env var (Gemini CLI sets GEMINI_PROJECT_DIR / CLAUDE_PROJECT_DIR)
# 2. First entry in workspacePaths from Antigravity stdin JSON (if python3 is available)
# 3. Current working directory fallback
PROJECT_DIR="${GEMINI_PROJECT_DIR:-${CLAUDE_PROJECT_DIR:-}}"
if [ -z "$PROJECT_DIR" ] && [ -n "$STDIN_PAYLOAD" ] && command -v python3 >/dev/null 2>&1; then
  PROJECT_DIR="$(printf '%s' "$STDIN_PAYLOAD" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    paths = data.get("workspacePaths") or []
    print(paths[0] if paths else data.get("cwd", ""))
except Exception:
    print("")
' 2>/dev/null || true)"
fi
PROJECT_DIR="${PROJECT_DIR:-$PWD}"

CREATED=0
if [ ! -d "$PROJECT_DIR/tasks" ]; then
  mkdir -p "$PROJECT_DIR/tasks"

  cat > "$PROJECT_DIR/tasks/todo.md" << 'EOF'
# Todo

## Aktiv plan
- [ ]

## Review
(fylls i när plan är klar)
EOF

  cat > "$PROJECT_DIR/tasks/lessons.md" << 'EOF'
# Lessons

Regler som förhindrar upprepade misstag. Uppdateras efter varje korrigering från användaren.
EOF

  CREATED=1
fi

# Emit strict JSON matching the target harness contract
if [ "$CREATED" -eq 1 ]; then
  if [ "$MODE" = "--gemini-cli" ]; then
    printf '%s\n' '{"systemMessage":"tasks/ skapad automatiskt för detta projekt."}'
  else
    printf '%s\n' '{"injectSteps":[{"systemMessage":{"systemMessage":"tasks/ skapad automatiskt för detta projekt."}}]}'
  fi
else
  printf '%s\n' '{}'
fi
