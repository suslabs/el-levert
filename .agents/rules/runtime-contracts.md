---
name: runtime-contracts
description: Runtime invariants, optional behavior, errors, and Discord command conventions
activation: always_on
version: 1.0.0
---

# Runtime Contracts

- Leave fields initialized by load or setup absent until then. Only initialize to null when it represents a real state such as an inactive timer, lazy cache or unset callback.
- Never apply mechanical replacements to nullish checks, optional chaining, error handling, or fallbacks. Judge each expression individually by actual runtime semantics and contract guarantees.
- Distinguish invariants from real variants. Trust structures guaranteed by types, lifecycle, or control flow; do not add optional chaining, type checks, or nullish guards to invariant members. Fail clearly when an invariant is broken.
- Use `?.` and `??` for genuinely optional values. A present logger has standard methods, so use `logger?.warn(...)`. Trust live interaction methods and the command manager hierarchy. Preserve callable checks for polymorphic hooks and duck-typed capabilities.
- Keep legitimate `manager?.unload()`, `server?.close()` and nullish coalescing concise. Never guard guaranteed `interactionContext.reply`, `session.context.clone`, `msg.author.id`, `msg.channelId`, `interaction.showModal`, `interaction.isModalSubmit` or `getClient().permManager`. Remove dead defensive branches. Never add speculative branches or silently corrupt data.
- Optional `_child*` hooks, `onExit`, `onDestroy`, duck-typed `ctx.getReply` and revision encode/decode/label callbacks are variants. Preserve the explicit function check in the shared helper or use an early-return guard when delegating by hand, never a ternary. For an explicit message, optional `ctx.getReply()` and final null, use a full if/else if/else with a callable check. Never nest the choice inside `??`.
- When a domain-specific fallback requires manual delegation, guard with `if (typeof this.encode !== "function") { return value; }` before `return this.encode(field, value);`. For a genuinely optional handler use `return this.handler?.getReply(this.msg) ?? null;`. Never expand legitimate optional chaining into verbose branches.
- Reuse FunctionUtil for equivalent callback selection, validation, conditional binding, template installation and invocation. Use call or apply for optional calls and callOr or applyOr for explicit fallbacks. Preserve the receiver, laziness and existing result semantics. Keep domain guards where absence skips work, prevents an await or selects another path. Resolve multi-source fallback chains with explicit `if / else if / else` and early rejection guards.
- Use the repository's specific error classes; do not throw generic `Error`. Avoid silent fallbacks that hide invalid state. A view that dispatches a registered command uses `InteractionContext.executeCommand`. Command admission and authorization use the clicking actor. Keep the original view context separate.
- In Discord commands, assume Discord runtime; do not check `isDiscord`. In command files (`src/commands/**`), normal inclusion/exclusion rules do not apply: only things which need to be used from the outside or from child classes belong on the class (e.g. shared parent-command behavior reused via `this.parentCmd`), and all other helpers belong outside at module scope (or in utility modules for general reuse).
- Validate external input where it enters the system. Pass the validated representation to downstream handlers. Keep domain-specific checks with the code that interprets that input.
- Parent commands such as TagCommand and EvalCommand own shared instance methods like formatError, formatReply and parseBase. Keep leaf helpers at module scope. Extract repeated calculations according to their scope.
- Normalize optional argument objects at entry and apply defaults once. Subsequent code reads the guaranteed options object directly. Reserve optional chaining for actual optional values inside it. Reuse the established owner for repeated preparation, dispatch, and response resolution.
- Use `null` for an explicitly empty slot in a contract that still applies. Leave a conditional field absent when the concept does not apply and use `delete` when a property ceases to be part of the object's state. For example, a root eval context has no `parent` field, and a nested context drops that field at disposal.
- Keep permission decisions at their policy boundary. Pass audit attribution to persistence separately from authorization. Preserve the distinction between invoking author, interaction actor, and session owner.
- Call the runtime singleton getters `getClient()`, `getConfig()`, and `getLogger()` at the point of use. Never bind an entire returned singleton to a variable or field, even within one function. Bind a specific collaborator or settings section when reused, such as `const tagManager = getClient().tagManager`. Call `getLogger()` where logging occurs. Keep explicitly passed loggers at the lower-level client and global error handler boundaries.
- Put message-level headers and status text in `content`. Use an embed title for the subject of the embed itself, such as the item in a recipe card.
