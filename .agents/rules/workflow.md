---
name: workflow
description: Planning, ambiguity handling, testing, review, and Git safety
activation: always_on
version: 1.0.0
---

# Workflow

- **Never perform mechanical replacements.** Every edit must be judged case-by-case against the surrounding code's semantics and readability; inspect each call site individually instead of doing pattern sweeps, and immediately revert any mechanical bloat spotted during diff review.
- Before editing, walk the affected trees from runtime entry points through factories, inheritance, composed collaborators, and the data boundaries. Map ownership, lifecycle, callers, variants, and affected tests. Compare the previous revision and comparable implementations. Implement the complete change, then audit the diff for correctness, layering, errors, missed callers, and dead code. Fix issues found in the audit.
- For work spanning turns or context compactions, keep the current plan on disk with the user decisions, verified state, pending changes, and exact next step. On resume, read it and check the worktree and commits. Use current source and recorded command results to confirm what was actually finished. Keep review-only proposals pending until authorized.
- Before committing, review the entire change against the prior revision. Check dependencies in both directions, local style, semantic grouping, logical spacing, and all migrated callers. For a series under review, examine every local commit and apply corrections forward when preserving Git history is required.
- Group related fixes into cohesive commits. Use a separate commit when an independent change benefits from its own review or rollback.
- Carry authorized work through implementation, audit, and verification until the requested behavior works and known issues introduced by the work are resolved. Do not stop at a partial result while further progress is possible; report any external blocker and remaining work explicitly.
- Resolve routine implementation choices independently and document material assumptions. After a cohesive change set, run the relevant tests or build, investigate failures, and rerun until they pass. Return control only when the work and verification are complete or an external blocker prevents further progress.
- When the affected design is flawed, step back and revise the complete affected path; do not stop at a minimum patch or preserve broken code as legacy. Keep one implementation per concept and remove replaced paths after migrating consumers.
- For minor ambiguity, infer a choice from user intent, nearby code, and repository conventions and proceed. Ask only when the uncertainty materially affects behavior, compatibility, security, data integrity, or an irreversible action and no safe default is clear. Mention material assumptions and their effects in the final summary.
- When these rules do not specify a detail, inspect comparable code in the repository and follow its established patterns; do not invent a style by preference.
- Add focused tests for changed behavior and edge cases. Run tests after a cohesive change set, not after every small edit; prefer localized suites over full-repository runs.
- Never run Git commands that can discard or overwrite staged or unstaged work, including `reset --hard`, `checkout --`, `restore`, or `clean`. Inspect the worktree before editing and preserve unrelated changes.
- Report what changed, why, how it was verified, and material limitations. Do not claim tests or checks that were not run.
