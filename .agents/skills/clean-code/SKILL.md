---
name: clean-code
description: Use for planning, coding, debugging, refactoring and reviewing this repository, including resuming an existing task or preparing a commit.
---

# Clean Code

Follow the workflow in `.agents/rules/workflow.md`. The root `AGENTS.md` is the generated copy of all rule bodies. Always read the current source rules and lint configuration before editing, including after compaction.

## Apply the rules to the actual task

- Start from the user's words and the accepted plan. For each requested outcome, track the owner and consumers, a working case to preserve, a failure or change case to verify, and the evidence still needed. Use the existing plan or progress file for long tasks. Keep unrelated user changes separate.
- Compare the current implementation with the prior revision. Name the entry point, decision and observable result. Inspect the nearest comparable implementation and existing utilities before proposing a new abstraction. Explain one concrete finding in the progress update.
- When the user challenges a choice, check it against that evidence. Answer the question directly. A challenge alone grants no permission to change the contract or reduce scope.
- For a migration, inspect each candidate individually and follow consumers in both directions. Keep a reason for each distinct behavior retained. Reject mechanical changes, god classes, hollowed layers and ad hoc patches.
- If a requested outcome would change, keep it pending and get explicit agreement before changing scope. A smaller test sample, an easier subsystem or a successful happy path cannot replace a requested deliverable.

## Finish against the request

Compare each outcome with the final diff and actual verification. Include relevant untracked files, staged changes and commits. Record commands, results, open items and the exact next step. Respect the user's check and commit timing. Include the local commit for an implementation goal unless deferred or excluded. Verify its contents before reporting completion.
