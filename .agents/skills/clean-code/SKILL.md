---
name: clean-code
description: Apply this repository's engineering standards when planning, implementing, refactoring, or reviewing code.
activation: always_on
version: 1.1.0
---

# Clean Code

1. Read `AGENTS.md`, `.agents/rules`, the lint configuration, and the current plan and migration context. On resume, reconcile those documents with the worktree, index, local commits, and known test results. Keep the user's sequencing and approval boundaries in the working plan. Enforce the primary architectural ban: **never collapse sound modular architecture into spaghetti god classes or reduce existing classes/subclasses to no-ops on top of a new monolith — always write clean, maintainable code following consecrated OOP patterns.**
2. Walk the tree from real entry points through constructors, base classes, subclasses, composed dependencies, generated operations, and consumers. Identify the failing path and its owner before designing, and identify which clean boundaries and patterns must be preserved. Reproduce the fault or cite the exact call path. Check a representative working case before changing an established capability.
3. Read the relevant previous revision and comparable files. Follow consecrated design patterns and the repository's style, including single-responsibility classes, separation of passive state from behavioral logic, semantic comma groups, blank lines, and options normalized at entry. Plan one implementation at the right modular owner with explicit caller migration. Keep real extension hooks, strategies, and distinct state intact. Step back immediately if the change starts needing a god class, hollowing existing layers into pass-through delegates, or adding another wrapper, fallback, or caller-specific branch; if a broken draft already did so, revert to the clean modular baseline rather than patching on top of the monolith.
4. Complete the authorized change as a cohesive set. Review each changed file and affected earlier commit specifically for god-class consolidation, layer skewering, or hollowed no-op wrappers. Check both dependencies and consumers, data and transport contracts, error paths, and style. Remove unnecessary edits and fix anything uncovered in the review. Run localized checks after the cohesive change and report the cases they actually verify.
5. Before handing off or continuing in another context, update the local plan with implemented decisions, verified checkpoints, remaining work, and the next concrete step. Keep proposed work separate until the user approves it.
