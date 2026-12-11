---
name: clean-code
description: Apply this repository's engineering standards when planning, implementing, refactoring, or reviewing code.
activation: always_on
version: 1.1.0
---

# Clean Code

1. Read `AGENTS.md`, `.agents/rules`, the lint configuration, and the current plan and migration context. On resume, reconcile those documents with the worktree, index, local commits, and known test results. Keep the user's sequencing and approval boundaries in the working plan.
2. Walk the tree from real entry points through constructors, base classes, subclasses, composed dependencies, generated operations, and consumers. Identify the failing path and its owner before designing. Reproduce the fault or cite the exact call path. Check a representative working case before changing an established capability.
3. Read the relevant previous revision and comparable files. Follow the repository's style, including semantic comma groups, blank lines, and options normalized at entry. Plan one implementation at the right owner with explicit caller migration. Keep real extension hooks and distinct state. Step back if the change requires another wrapper, fallback, or caller-specific branch to compensate for the same broken contract.
4. Complete the authorized change as a cohesive set. Review each changed file and affected earlier commit. Check both dependencies and consumers, data and transport contracts, error paths, and style. Remove unnecessary edits and fix anything uncovered in the review. Run localized checks after the cohesive change and report the cases they actually verify.
5. Before handing off or continuing in another context, update the local plan with implemented decisions, verified checkpoints, remaining work, and the next concrete step. Keep proposed work separate until the user approves it.
