---
name: ultracode
description: High-rigor implementation mode using high effort and the mandatory verification checklist before marking any task done. Use for non-trivial features, refactors, bug fixes, or when the user invokes /ultracode.
---
# Ultracode

Implement the requested change with high rigor.

1. State that you are using **`high`** effort level.
2. Follow `tasks/todo.md` if an approved plan exists, marking items complete as you go.
3. Before marking any task complete, verify every item:
   - [ ] Tests pass
   - [ ] No regressions introduced
   - [ ] Edge cases considered
   - [ ] Diff reviewed against `main`
   - [ ] No hardcoded secrets or security regressions introduced
   - [ ] If UI was modified: Apple HIG checklist verified (touch targets, dark mode, text scaling, contrast, labels)
4. For non-trivial changes, delegate a read-only audit to the `code-reviewer` subagent.
5. If a fix feels hacky, stop and ask: *"Knowing everything I know now, what's the elegant solution?"*
6. Ask yourself: *"Would a staff engineer approve this?"* before presenting the result.
