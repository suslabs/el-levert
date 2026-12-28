---
name: clean-code
description: Use for planning, coding, debugging, refactoring and reviewing this repository, including resuming an existing task or preparing a commit.
---

# Clean Code

**Every edit is a full-context edit. Piecewise source edits are prohibited.** Read and revise the entire affected method and its surrounding flow under the repository rules, including existing lines. Check its owner, callers, consumers and supported variants. Read the resulting code in context before moving on, even for a small correction. Never use the diff alone as the scope of the edit or review.

Follow the workflow in `.agents/rules/workflow.md`. The root `AGENTS.md` is the generated copy of all rule bodies. Always read the current source rules and lint configuration before editing, including after compaction.

## Before each work package

Read the current plan and progress. Compare them with the index, worktree and local commits. Reopen reverted or incomplete steps. Trace the entry point through the real owner to the next consumer. Record the paths and symbols of a working comparison, the existing utilities you will reuse, what can fail and how the failure is handled. Resolve missing evidence before writing code. Apply this to planning, implementation and corrections.

## Apply the rules to the actual task

- Start from the user's words and the accepted plan. For each requested outcome, track the owner and consumers, a working case to preserve, a failure or change case to verify, and the evidence still needed. Use the existing plan or progress file for long tasks. Keep unrelated user changes separate.
- Compare the current implementation with the prior revision. Name the entry point, decision and observable result. Inspect the nearest comparable implementation and existing utilities before proposing a new abstraction. Explain one concrete finding in the progress update.
- When the user challenges a choice, check it against that evidence. Answer the question directly. A challenge alone grants no permission to change the contract or reduce scope.
- For a migration, inspect each candidate individually and follow consumers in both directions. Keep a reason for each distinct behavior retained. Reject mechanical changes, god classes, hollowed layers and ad hoc patches.
- If a requested outcome would change, keep it pending and get explicit agreement before changing scope. A smaller test sample, an easier subsystem or a successful happy path cannot replace a requested deliverable.

## Review each patch before continuing

Read the changed flow and compare it with the original, its callers and the neighboring implementation. Check the actual utility contracts, ownership, preserved behavior, errors, lifecycle and cleanup. Remove duplicated work and unneeded abstractions. Check imports, member order, declaration groups, spacing, names, expressions and SQL against the rules. Fix violations now. Keep tests at the requested boundaries.

Apply the instructions through the actual code and its callers. A user example identifies a pattern to investigate throughout the affected scope. Understand the purpose of each applicable rule and choose the clean expression or boundary for that particular flow. Destructure related properties inside the function body; use direct single-property access. Keep singleton lookups at the point of use and bind only reused specific collaborators. Mechanical checks identify definite violations, not replacements or a substitute for judgment. Do not create a second checklist or approval process.

Use this priority when choosing between otherwise valid implementations: maintainability, correctness, clear control flow, then repository style. All four are required. Follow the real class boundaries, consumers, lifecycle and nearby working implementations. If a choice strains one of those requirements, reconsider the design at its owner instead of compensating in callers or introducing a parallel path.

## Finish against the request

Compare each outcome with the final diff and actual verification. Include relevant untracked files, staged changes and commits. Record commands, results, open items and the exact next step. Respect the user's check and commit timing. Include the local commit for an implementation goal unless deferred or excluded. Verify its contents before reporting completion.
