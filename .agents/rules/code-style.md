---
name: code-style
description: JavaScript style, repository utilities, data conventions, and SQL formatting
activation: always_on
version: 1.0.0
---

# Code Style

- **Never perform mechanical replacements.** Evaluate every file and expression individually on readability, nesting depth, and intent. Only decompose genuinely multi-level nested object expressions or complex spreads; leave simple single-level object literals, inline `: undefined` properties, and straightforward expressions alone instead of mechanically expanding them.
- Format changed code with Prettier. Keep edits scoped to relevant files and write readable, direct code without obfuscation.
- Prefer `const`. In source code, group declarations when they share a clear purpose and the group stays easy to scan. Use a blank line between distinct concerns, such as reading a command argument and looking up the corresponding user. Use a blank line between related declarations when a substantial initializer obscures their connection. Judge this in context. Let test setup and assertions determine how test declarations read. Normalize input parameters in place at function entry rather than creating aliases.
- Access a single object property directly, as in `const command = invocation.command`. Use object destructuring for related fields. Array and tuple destructuring can bind one element when that makes the code clearer.
- Use short, descriptive names consistent with nearby code; use `i` for loop counters and `idx` for other indices.
- Use `msg` for local variables when building or formatting log or error text. Use `errMsg` or `logMsg` only when needed to distinguish that text from another message, such as a Discord message already named `msg`.
- Use a single-layer ternary for a clear two-way expression, judging readability case-by-case rather than mechanically converting every `if / else` or forcing nested/complex branches into ternaries. Keep complex or multiline branches as `if / else`; chain mutually exclusive conditions with `else if`. Use `switch` for enum alternatives.
- Normalize options at entry with the existing utility. Reuse `ObjectUtil.setValuesWithDefaults` for an object with declared defaults, and read the normalized values directly. For an unresolved option, use a named local with `options.name ?? default`. Group extracted option declarations together in one `const` block (or a few semantic `const` groups when distinct) rather than putting each option on its own separate declaration line. Apply each default once. Preserve presence separately when omission and explicit `null` mean different things.
- Keep one implementation and source of truth per concept. Extend or replace the existing owner instead of adding parallel helpers, state, calculations, or fallback paths.
- Do not invent local conventions. Before choosing an implementation style not specified here, inspect comparable code in the repository and follow its established pattern. When no comparable pattern exists, choose the clearest design consistent with repository architecture.
- When revising an existing flow, read its prior revision and neighboring implementations before writing or reviewing the diff. Apply the established styling to the full changed flow. Prettier cannot check semantic declaration groups or logical spacing. Short write preparations and related delivery options often read well together. A long request followed by response parsing can read more clearly as separate steps. Start an independent action or control block after a blank line.
- Preserve debugger inspection points for meaningful results at schema, parsing, and delivery boundaries. Name built schemas, parsed inputs, and prepared payloads when they need to be inspected before use. Build `responseSchema` before assembling the AI request so the debugger can inspect it at dispatch. Judge by the value's role even when used once, and keep straightforward expressions inline.
- Keep embed construction in its own declaration block. Separate it from the message header and other reply fields.
- Check `src/util` before implementing common behavior. Use `Util.first` for a clear, single first-element access (when `[0]` is accessed alongside `[1]`, `[2]`, etc. in a row, direct indexing is allowed instead of `Util.first`). Use `Util.empty` for empty strings and collections; never use collection helpers on numbers. Do not compare strings to `""` or collection lengths to zero as an emptiness check.
- Do not check `=== undefined`; use `typeof value === "undefined"`. Prefer a strict `null` or `undefined` check when only one is possible; use `== null` only when both are valid possibilities.
- Freeze enums with `Object.freeze`. When freezing a definition, freeze only its outermost object or array. Keep entries and nested collections unfrozen, including those in enums, schemas, configuration tables, and generated definitions.
- Use `Util.durationMillis` for millisecond durations and `Util.durationSeconds` for second durations. Use the unit the consumer expects. Keep SQL indentation at four spaces, with compact simple queries and balanced formatting for complex ones.
- Avoid dead wrappers and variables. Do not add comments that merely restate the code.
