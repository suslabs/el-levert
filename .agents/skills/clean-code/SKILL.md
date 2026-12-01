---
name: clean-code
description: Apply this repository's engineering standards when planning, implementing, refactoring, or reviewing code.
activation: always_on
version: 1.1.0
---

# Clean Code

1. Read `AGENTS.md`, `.agents/rules`, the lint configuration, and the current plan and migration context. On resume, reconcile those documents with the worktree, index, local commits, and known test results. Keep the user's sequencing and approval boundaries in the working plan.
2. Walk the tree from real entry points through constructors, base classes, subclasses, composed dependencies, generated operations, and consumers. Map the owner of each responsibility and each state transition. Check neighboring subsystems for the same ownership mistake. Choose inheritance only for shared subtype contracts and composition for capabilities.
3. Read the relevant previous revision and comparable files. Follow the repository's style when editing, including semantic comma groups, blank lines, and options normalized at entry. Keep real extension hooks and distinct state. Fix invariants at the owner and remove obsolete paths only after accounting for every caller.
4. Complete the authorized change as a cohesive set. Review each changed file and any affected earlier commits against their previous revisions. Check both dependencies and consumers, data and transport contracts, error paths, and style before running localized checks. Correct fixture contracts at their source and report actual verification.
5. Before handing off or continuing in another context, update the local plan with implemented decisions, verified checkpoints, remaining work, and the next concrete step. Keep proposed work separate until the user approves it.
