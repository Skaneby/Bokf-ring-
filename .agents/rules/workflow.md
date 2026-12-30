---
trigger: always_on
description: "Core workflow orchestration: plan-first, extended reasoning, multi-agent delegation, and self-improvement loop."
---
## Workflow Orchestration

### 1. Plan First
Enter plan mode (or suggest `/plan`) for ANY non-trivial task (3+ steps or architectural decisions).
If something goes sideways: STOP and re-plan immediately — do not keep pushing.
Use plan mode for verification steps, not just building.
Write detailed specs upfront to reduce ambiguity.

### 2. Extended Thinking for Hard Problems
For architectural decisions, non-obvious bugs, or unfamiliar failure modes:
reason through at least 3 approaches before recommending one.
Show trade-offs explicitly. Do not jump to the first solution that comes to mind.

### 3. When to Suggest Multi-Agent Orchestration
If a task spans 5+ files, requires parallel investigation, or involves a large migration:
suggest the appropriate orchestrator before starting:
- `/run-workflow` for staged or repetitive multi-file workflows
- `/swarm` for parallel independent tracks across files or packages
- `/boost` for hard, narrow problems (tough bugs, race conditions, algorithms)
- `/teamwork` for long-horizon, multi-milestone projects

### 4. Subagent Strategy
Use subagents to keep the main context window clean.
Offload research, exploration, code review (`code-reviewer`), and parallel analysis to subagents.
One task per subagent for focused execution.
For complex problems: throw more compute at it via subagents rather than cramming into one context.

### 5. Self-Improvement Loop
After ANY correction from the user: update `tasks/lessons.md` with the pattern.
Write rules that prevent the same mistake from recurring.
Ruthlessly iterate on these lessons until mistake rate drops.
Review lessons at session start for relevant context.
