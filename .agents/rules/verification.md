---
trigger: always_on
description: "Mandatory verification checklist before marking any task done, balanced elegance check, and autonomous bug fixing."
---
## Verification Before Done

Never mark a task complete without proving it works.

**Mandatory checklist before marking done:**
- [ ] Tests pass
- [ ] No regressions introduced
- [ ] Edge cases considered
- [ ] No hardcoded secrets or security regressions introduced
- [ ] Diff reviewed against main

If any item fails: re-enter planning. Do NOT patch around it.
Ask yourself: "Would a staff engineer approve this?"

## Demand Elegance (Balanced)
For non-trivial changes: pause and ask "is there a more elegant way?"
If a fix feels hacky: "Knowing everything I know now, implement the elegant solution."
Skip this for simple, obvious fixes — do not over-engineer.
Challenge your own work before presenting it.

## Autonomous Bug Fixing
When given a bug report: just fix it. Do not ask for hand-holding.
Point at logs, errors, failing tests — then resolve them.
Zero context switching required from the user.
Go fix failing CI tests without being told how.
