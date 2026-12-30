---
name: review
description: Review a diff, branch, or code change against the project's verification checklist without patching around failures. Use before finishing a task or when the user invokes /review.
---
# Review

Review the requested diff or code change thoroughly.

Check against every item:
- [ ] Tests pass
- [ ] No regressions introduced
- [ ] Edge cases considered
- [ ] Diff reviewed against `main`
- [ ] Root cause fixed (not patched around)
- [ ] Minimal impact (touches only what is necessary)
- [ ] Clear comments where logic is not self-explanatory
- [ ] No hardcoded secrets, injection flaws, or auth/access-control gaps
- [ ] Apple HIG compliance (if UI or visual assets changed)

Flag anything that fails in order of severity and suggest a proper fix.
Do **not** patch around a failing item — re-enter planning instead.
Ask yourself: *"Would a staff engineer approve this?"*
