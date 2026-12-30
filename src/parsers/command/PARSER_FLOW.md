# Text command parsing

Discord and CLI commands use the same text parser. Invocation parsing separates the command name from its input. Command dispatch resolves subcommands and help before running the eager synchronous parse pass ahead of the command handler.

## Compilation

`CommandParser` compiles the command's argument definitions once. A definition names its source, reader, type, and validation rules. It can use the default argument string, an earlier argument's typed value, or a context property. For example, `from: "argsText"` accesses the original invocation arguments through the context.

The schema accepts the reader and type declarations described in `schema/`. Groups compile their children before the group reader assembles them. Their children inherit the group's source unless they declare one. Each compiled argument has a unique name. References to other compiled arguments follow declaration order. `parser.requireArgs` or a required compiled argument enables the Discord command's usage reply for empty invocations.

## Source state

A parse session holds the argument results, syntax verdict, and opened sources. A text source records its text and a character offset. It opens when a reader first needs it. Sources with options are prepared first so every reader of that source sees the same text.

The default `args` source presents option-stripped text to text readers and readerless arguments. Named sources can still supply an earlier result's typed value directly. Text readers use that value's text representation. A derived argument carries an invalid source result forward without reading or coercing it.

## Readers

| Reader     | Input it produces                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Positional | The decoded token at index zero or the text from the requested positive index onward. It lexes only through the requested token and advances the source offset past it and its separators. |
| Rest       | The trimmed text from the source offset to its end. It consumes that remainder without lexing it.                                                                                          |
| List       | The decoded values of all tokens separated by its declared separators. The source offset stays in place.                                                                                   |
| Match      | The selected capture from the first regex match in the source text. Readers for the same pattern and source reuse one match.                                                               |
| Option     | The last occurrence of a declared option. The reader records missing values and duplicate occurrences and preserves the last input for diagnosis.                                          |
| Flag       | The presence of a declared bare switch without consuming following tokens. Rejects attached assignment values (`--flag=val`) with `unexpected_option_value` and records duplicates.        |
| Group      | The child results assembled into the declared property shape. An invalid child makes the group invalid.                                                                                    |

With only a positional prefix and a rest argument, `name "unfinished \path` yields `name` and the literal tail starting at the quote. A list reader or a positional reader asked to read that quoted token reports `Unclosed quote`.

## Options

The parser builds one option spelling index per source. During a parse the scanner walks the original source once and hands each registered spelling to its option reader. The reader interprets the assignment or next token and advances the lexer through its value. The scanner joins the retained spans once. It preserves the characters inside those spans.

Options can have long names, aliases, and a dashed shorthand. Depending on the reader's syntax, examples include `--user 123`, `--user=123`, `--user:123`, `--user = 123`, `-u 123`, and `user=123`. An attached empty assignment is an explicit empty string. A separate value-taking option followed by another registered flag has a missing value. Quoting or attaching a value lets it contain a flag spelling.

A bare `option` boolean flag means true. A complete standalone boolean literal, including a quoted one, can override it. The bounded lookahead reuses the lexer and lets the reader reuse the decoded token. If the candidate is an expression such as `"false".length`, the flag stays true and the expression remains in the source. Presence-only switches that may precede numbers or words in `BoolStrings` (such as `--uses 1`) use `kind: "flag"`, which never peeks or consumes following tokens and rejects attached values (`--flag=val`).

Options are interspersed by default. For example, `hello --debug --user 123 --title "hello world" remaining text` leaves `hello    remaining text` for the other readers. The option results are true, 123, and `hello world`. A standalone `--` ends option scanning. With `parser.leadingOptions: true`, the first non-option also ends the scan. Discord eval uses leading options so code such as `"a b".split(" ")` passes straight to the VM. CLI `vm_eval` accepts its existing trailing emulation options.

## Two-pass execution, results, and errors

Parsing uses an eager synchronous pass followed by an optional lazy asynchronous pass:

1. **Sync pass (`CommandParser.parse(context)`):** Always synchronous. Option scanning, all readers for available sources, sync coercion, and sync validation run in declaration order. `TextCommand.execute(context)` runs `context.parseArgs()` right before invoking the handler.
    - `BaseCommandType` subclasses declare async coercion explicitly via `static isAsync = true` (or by overriding `get isAsync()`). Non-`isAsync` types returning a `Promise` fail fast with `CommandError`.
    - `BaseCommandType` passes `(unwrappedInput, session, rawInput)` into subclass `coerce(...)` and owns type validation semantics (`isNumeric`, `hasLength`, `getLengthValue`, `isEmptyValue`).
    - An `isAsync` argument with coercible input runs its reader synchronously (advancing offsets and capturing read errors such as `duplicate_option`) and stores a `CommandArgumentResult` with `state = CommandArgumentStates.pendingCoerce`. Omitted `null`/`undefined` async inputs (including `required: true`) settle synchronously.
    - Any argument depending on a pending upstream argument (via `from` or `GroupCommandReader.getDependencies()`) stores `CommandArgumentStates.pendingRead` without reading yet.
2. **Async pass (`CommandParser.resolve(session)`):** Runs lazily in declaration order only when a caller requests a pending argument via `ctx.arg(...)` or explicitly calls `ctx.resolveArgs()`. Returns `session` synchronously when `!session.syntaxValid || !session.hasPending`, and deduplicates concurrent resolves via an internal `WeakMap` on `CommandParser`.

Every compiled argument produces a `CommandArgumentResult` (`name`, `input`, `value`, `valid`, `issues`, `state`) in `session.results`. A result can be invalid without an issue. Group and derived argument results carry that verdict forward.

A committed read that encounters an unclosed quote stops the parse, records a session-level syntax error (`session.syntaxValid = false`), and aborts any remaining pending results (`session.abortPending()`). Non-`ParserError` rejections during `resolve(session)` propagate while leaving unresolved arguments pending for retry.

`ctx.parseArgs()` is always synchronous and caches the session per context instance. A clone parses its own input. `ctx.arg(name)` returns synchronously for resolved arguments (even when other arguments are pending) and returns a `Promise` only when a requested argument is pending. `ctx.arg()` checks all results and returns an object by argument name (resolving pending arguments if any). Pass `{ validate: true }` to inspect argument results, or use `ctx.resolveArgs()` to resolve and inspect the full session.
