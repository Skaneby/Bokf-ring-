---
trigger: always_on
description: "Select effort level (standard, high, xhigh) based on task complexity."
---
## Effort Levels

Select effort based on task complexity — state which level you're using and why.

| Task type | Effort |
|---|---|
| Typos, simple renames, obvious one-liners | standard |
| New features, bug investigation, refactors | high |
| Architecture decisions, migrations, unknown failure modes, cross-cutting changes | xhigh |

Drop back to `high` after a heavy task is done. Do not run `xhigh` on routine work.
