# Agent Instructions

This repository follows the shared template standards across AI tools:

- **Gemini / Antigravity & open-standard tools (Codex, Cursor, etc.):**
  see `GEMINI.md`, `.agents/rules/` (with `always_on` and `model_decision` triggers), `.agents/skills/` (reusable workflows), and `.agents/agents/`.
- **Gemini CLI:** reads `GEMINI.md`, `.agents/skills/`, and `.gemini/` (`commands/*.toml`, `agents/`, `settings.json`).
- **Claude Code:** reads `CLAUDE.md` and `.claude/` (`rules/`, `commands/`, `agents/`, `settings.json`).
- **Project-specific rules & domain context:** see `CLAUDE.md` (architecture, deployment on `main`, accounting domain, and known pitfalls).
- **Project state (shared):** see `tasks/todo.md` for the active plan and `tasks/lessons.md` for lessons learned.
