---
name: workflow
description: Scope, planning, implementation, review, verification and commits
activation: always_on
version: 3.0.0
---

# Workflow

## Core Engineering Discipline — Think, Don't Run on Autopilot

**Every rule below exists to support engineering judgment, never to replace it.**

- **Own the root cause — never patch symptoms or settle for the minimum change.** Before writing a workaround, null check, or pre-normalization at a callsite, stop and ask *"why does the caller have to do this, and which layer actually owns this contract?"* Ad-hoc patches and minimum-possible tweaks around broken designs are strictly prohibited. When an underlying mechanism or architecture is flawed, step back and do the full rewrite at the rightful owning layer — building cleaner, properly separated OOP components following consecrated patterns (never god classes or hollowed no-op wrappers).
- **Never pivot around old code or maintain legacy compatibility.** Nothing in this repo is sacred or needs backwards compatibility. Do not bend new designs around awkward existing code or leave old paths intact. Break internal APIs as much as needed for the cleanest architecture, migrate every caller, consumer, and persisted representation across the entire repo in the same change (no partial or half-converted migrations), and immediately delete dead functions, parameters, variables, aliases, and fallback paths.
- **Use logic and common sense to distinguish error-tolerant vs. error-intolerant contracts.** Do NOT blindly sweep null/empty guards into every function, and do NOT panic-revert real fixes when narrowing scope. Judge each callee individually:
  - *Accept null/empty/unmatched input* when absence is a normal part of its domain contract (DB row mappers, nullable snapshots, empty batch queries, parsers of optional fields, external API normalizers) — and stay type-strict against invalid non-matching types rather than swallowing garbage.
  - *Stay error-intolerant* when a valid object, array, string, or ID is a core contract invariant (`AIUtil.getText(parts)`, `DiscordUtil.getAttachments(msg)`, `CommandParser.parseInvocation(raw, content)`). Do not offload clear caller control flow into small helpers.
- **Review with genuinely fresh eyes — never confuse lint/tests with a review.** Passing Prettier, ESLint, and tests proves syntax and tested paths, not code quality. Before finishing any change, re-read the resulting code as if someone else wrote it: catch bloated `if` conditions, crammed/nested ternaries, redundant guards, dead variables, awkward splits, and caller-callee mismatches yourself instead of waiting for the user to point them out one by one.
- **Never apply principles mechanically or swing between extremes.** Evaluate every site individually by readability, control flow, and actual ownership. Preserve clean idioms (`return foundName && match.groups[foundName];`) instead of churning sound code to satisfy a pattern sweep.

## Mandatory for every edit — edit the full affected context

**Piecewise source edits are prohibited. Treat every change, including a one-line correction, as a full edit of the code it touches. The changed lines never define the review boundary.**

Read the complete enclosing function or method, the related class section, and the callers and consumers that establish its contract. Apply every applicable rule to that whole context, including lines that predate the change. Correct surrounding violations in the same edit. Reconsider ownership, generality, variants, state, failures and cleanup together with declaration groups, spacing, names, expressions, imports and member order. Preserve supported behavior beyond the immediate example.

Read the complete resulting flow again before moving on. A clean diff or passing lint cannot establish that the surrounding code follows the rules. Keep sound code intact and avoid unrelated churn. This requirement governs source edits, including tests, and applies equally to first drafts, refactors and follow-up corrections.

## Mandatory before planning, editing or advancing

Apply every rule below to each changed flow, including tests and later corrections. Before each work package, record the actual caller, owner, comparable implementation, reusable APIs and failure case in the plan or progress file. Inspect their code. After each patch read the resulting flow and compare it with that evidence, the plan and all applicable rules. Prioritize maintainability, correctness, clear control flow and style in that order; all are required. Correct violations before proceeding. Never rely on memory, a prior checklist or lint alone.

## Keep the user's scope intact

- Treat the request, accepted plan and subsequent decisions as the scope. Carry every deliverable, consumer, constraint and acceptance case through implementation, verification and handoff. Preserve earlier requirements when the user adds a correction or asks a question.
- Only the user can agree to reduce scope. Before dropping, substituting, deferring or weakening any part, explain the specific change and its impact and obtain explicit agreement. Silence, difficulty, time spent, a passing subset, context compaction and your own assumptions do not grant agreement. Continue independent work while a material decision is pending.
- Resolve ordinary implementation choices from the code and established conventions. Do not ask for routine approval or introduce new prerequisites. A question about a choice calls for evidence. Check the original requirement, callers and behavior before changing course.
- Ask for clarification when ambiguity materially affects behavior, compatibility, security, data integrity or an irreversible action and no safe default is clear. Document material assumptions and their effects.
- Respect the requested mode and timing. For discussion, review or a plan only, keep changes proposed until implementation is authorized. Follow explicit instructions to defer checks or commits. Never treat a deferred step as finished.

## Before editing and after a resume or compaction

1. Read the complete root `AGENTS.md`, every `.agents/rules/*.md` file, `.agents/skills/clean-code/SKILL.md`, `.eslintrc.cjs` and any applicable local instructions. Read the current plan and progress files. Inspect the worktree, index, recent commits and prior revision. Recover the actual requirements and pending work from the conversation and files. If context is missing, retrieve it before deciding.
2. For multi-step work, record each requested outcome, affected entry points and consumers, preserved behavior, and how to verify it. Use the existing plan or task list. Include review, verification and the applicable commit step. Give the user a short update naming the scope and a concrete finding from the code. A claim that you read the rules is insufficient.
3. Trace the real path through construction, inheritance, registries, generated operations, collaborators and state or output owners. Inspect nearby implementations and existing utilities. At each boundary identify trusted inputs, external inputs, invariants, variants, failures and the next consumer. Reproduce the defect or cite its exact mechanism. Establish a working comparison case. Distinguish observed failures from design preferences.

Include callers outside the initial file list. Record changed and retained variants and verification for each. Reopen any missing caller or stage marked complete.

## Plan and checkpoint

- Write reviewable plans with the real files and callers, user-visible behavior before and after, API signatures, data shapes, state, errors, lifecycle and concurrency branches, cleanup owner and acceptance cases. Explain why the design preserves each layer and pattern. Record open facts and how to verify them. Separate independent features with prerequisites, order and completion criteria.
- For each setting record name, location, type, unit, shipped default, validation, supported values and behavior for existing configurations that omit it.
- For a plan followed by a goal, keep the plan and progress file untracked in the repo root. Provide a goal prompt in chat naming both files. Include the required reading, full scope, prior-revision comparison, owner and failure analysis, case-by-case migration, diff review, focused verification and commit instructions. Explicitly ban spaghetti god classes, hollowed no-op layers, ad hoc fixes and mechanical replacements. Require redesign at the rightful owner when callers would otherwise need workarounds.
- For work spanning turns or compactions, keep decisions and pending steps on disk. Checkpoint each cohesive change with implemented decisions, actual results, open items and the exact next step. Record any agreed scope change with the user's decision. On resume compare the checklist to the worktree, tests and commits and start at the first unfinished item.

## Implement and review

- Fix the entire affected path at its owner. Keep unrelated work out. Never perform mechanical replacements. Inspect each candidate individually. Search in both directions for callers, subclasses, generated uses and dependencies. Migrate every equivalent use and remove the superseded path, including stale tests and documentation.
- A search match is a candidate, never proof of a defect. No blind search-and-replace or template-driven edits anywhere. Justify each edit by that site's behavior or clarity. Check for repeated validation, copying, formatting and normalization at adjacent layers.
- For each remaining candidate, verify the contract that makes it different and record the reason by file or coherent group. A deliberate variant has a distinct behavior you can demonstrate. If behavior is unclear, investigate it and keep it open.
- Read the complete diff against the prior revision and the plan, including new files and every relevant local commit. Check normal and failure paths, preserved variants, ownership, style and duplicate validation, preparation or state across layers. Remove cosmetic churn. Reject god classes, cross-layer coupling, hollowed delegates and caller workarounds. Fix defects before committing. Apply corrections forward when history must be preserved.
- If two attempts at a blocker produce no new evidence, record what was ruled out and switch approaches. Continue authorized work until complete. If an external blocker remains, identify it, what is affected and what is still pending.

## Verification and completion

1. Add focused regression and working-case tests for each changed behavior, covering meaningful edge cases through real paths with minimal mocking. Run after a cohesive change set, never after every small edit. If the user reserves verification for commit time, wait until then. Run relevant localized suites or builds, ESLint, Prettier and diff checks. Reserve full test runs for exceptional cases. Investigate failures, correct the cause and rerun affected checks.
2. Compare each original requirement and later decision with the actual diff and evidence. Record the implementation location, verification result and any remaining gap. A passing suite alone cannot establish scope coverage. Reopen any missed item and finish it before declaring completion.
3. Finish implementation goals with cohesive local commits unless the user defers or excludes committing. Split independent changes when separate review or rollback helps. Inspect the index, stage only task changes, review the staged diff, commit and verify the resulting revision and worktree. Preserve unrelated edits and untracked plans. Never discard staged or unstaged work or use destructive Git commands. Push only when requested.
4. Reconcile plan and progress with the final state. Report what changed, why, actual verification, relevant assumptions, limitations, and the commit ID or reason a commit is pending. Never report skipped checks as passed or a partial migration as complete.

Never run Git commands that can overwrite or discard staged or unstaged work, including `reset --hard`, `checkout --`, `restore` or `clean`.

## Maintaining these instructions

Edit the sources in `.agents/rules/`. All five core files are required. Additional Markdown rules are included automatically. Preserve local root edits in the sources before running `node scripts/generate-agents.js`. Review and commit both together. Verify with `node scripts/generate-agents.js --check` (also runs before npm lint). Keep the complete instruction chain within 32 KiB including CRLF. Check `codex debug prompt-input` from the root and an affected subdirectory after changing instruction discovery.
