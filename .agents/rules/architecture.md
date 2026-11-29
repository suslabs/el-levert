---
name: architecture
description: Architecture, class structure, and complete API changes
activation: always_on
version: 1.0.0
---

# Architecture

- Fix root causes. Do not add workarounds, duplicate logic, dead code, compatibility layers, or aliases. Keep one source of truth for each concept; do not create parallel state, calculations, validation, or behavior. When changing an API or pattern, update every caller and remove obsolete paths.
- Do not stop at the smallest patch when the affected design is flawed. Replace the affected path with a coherent design, migrate its callers and persisted representation, and remove the obsolete implementation. Keep the scope centered on that subsystem, but complete the required refactor instead of treating broken existing code as legacy to preserve.
- Never move helpers, classes, or abstractions mechanically. Judge every function and utility by actual semantic ownership and coupling before relocating or merging it.
- Keep domain logic separate from reusable logic. Check existing utilities and abstractions before adding new ones. Prefer a clear, purposeful design over both ad-hoc code and unnecessary abstraction or caching.
- Put files in their architectural home. Use one class per file except for tiny throwaway helpers. Keep state and behavior with their owning class.
- Use unexported top-level functions ("free-floating" functions) strictly for truly independent, module-local helpers (pure logic including pure helpers local to utility modules such as `VMUtil` or `EmulationCommandUtil` that never touches or affects a class). Anything that touches or affects a class in any way must live on the class — including throwing a class domain error (`ClientError`, `AIError`, `UtilError`, etc.), reading runtime globals/class constants/state, or constructing objects that affect the class's return type or domain contract. An explicit exception applies to command files (`src/commands/**`): in command files, the normal rules about class inclusion or exclusion do not apply — only things which need to be used from the outside or from child classes belong on the class, and all other helpers stay outside at module scope. Use private static methods (`static _...`) for stateless class-specific helpers (including helpers accessed from subclasses or within the class hierarchy), and instance methods for anything remotely stateful (including HTTP/API requests, Discord communication, emulation, and manager/database operations). Keep `DiscordUtil` strictly for generally reusable, stateless Discord utility functions usable across the codebase, and put reusable domain/subsystem utilities in the appropriate domain or misc utility module (such as `EmulationCommandUtil`, `VMUtil`, `DatabaseUtil`, or `src/util/misc/*`).
- Private members use a leading underscore (`_method`, `_property`); do not use JavaScript `#private` fields. Public members precede private members; within each section, static members precede instance members. In `Fake*` classes, statics follow the constructor. Utility classes may group private helpers with related public members.
- Order methods by execution flow. Put tightly coupled helpers immediately before their caller. Separate logical blocks with blank lines.
- Order imports as: `node:` modules, other external modules, core/dependent classes, structs, enums, client imports, utilities (`Util.js` first), then errors.
