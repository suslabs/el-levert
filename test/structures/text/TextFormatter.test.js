import { expect, test, vi } from "vitest";

import TextFormatter from "../../../src/structures/text/TextFormatter.js";
import TextOperations from "../../../src/structures/text/TextOperations.js";
import CoreTextOperations from "../../../src/structures/text/CoreTextOperations.js";
import { TextFormats } from "../../../src/structures/text/TextFormats.js";
import TextFormat from "../../../src/structures/text/TextFormat.js";
import builtinTextFormats from "../../../src/structures/text/formats/index.js";
import TextKinds from "../../../src/structures/text/TextKinds.js";
import * as helpers from "../../../src/structures/text/format.js";

import UtilError from "../../../src/errors/UtilError.js";

test("exports each declared operation through the generated entry point", () => {
    expect(Object.keys(helpers).sort()).toEqual(["fmt", "TextFormats", ...Object.keys(TextOperations)].sort());
});

test("binds declared operations and output formats to the same dispatcher", () => {
    const { bold } = helpers;
    const calls = { normalize: 0, emit: 0 };
    const custom = {
        badge: {
            kind: TextKinds.inline,
            prepare(formatter, value) {
                calls.normalize++;
                return formatter.inline(value);
            },
            emit(value, out) {
                calls.emit++;
                out.literal("[");
                out.value(value);
                out.literal("]");
            }
        }
    };

    class TerminalText extends TextFormat {
        static $name = "terminal";

        static operations = {
            badge(value, out) {
                out.syntax("<");
                out.value(value);
                out.syntax(">");
            }
        };
    }

    class UppercaseText extends TextFormat {
        static $name = "uppercase";

        static operations = {
            literal(text, out) {
                out.literal(text.toUpperCase());
            }
        };
    }

    const formatter = new TextFormatter({
        operations: [TextOperations, custom],
        formats: [builtinTextFormats, [TerminalText, { uppercase: UppercaseText }]]
    });

    const { fmt, badge } = formatter.helpers;
    const value = fmt`Status: ${badge(bold("ok"))}`;

    expect(value.render("terminal")).toBe("Status: <ok>");
    expect(calls).toEqual({ normalize: 1, emit: 0 });
    expect(value.render(false)).toBe("Status: [ok]");
    expect(value.render(true)).toBe("Status: \\[**ok**\\]");
    expect(calls).toEqual({ normalize: 1, emit: 2 });
    expect(formatter.render(bold("hello"), "terminal")).toBe("hello");
    expect(fmt("uppercase")`Status: ${"ready"}`).toBe("STATUS: READY");

    const table = formatter.helpers.table([[badge("Value")]], { header: [[badge("Name")]] });
    const plainTable = table.render(false);
    expect(table.render(true)).toBe("```\n" + plainTable + "\n```");
    expect(calls).toEqual({ normalize: 3, emit: 6 });

    const standard = new TextFormatter({ operations: [TextOperations], formats: builtinTextFormats });
    expect(() => standard.render(value, TextFormats.plain)).toThrow(UtilError);
    expect(
        () => new TextFormatter({ operations: [TextOperations, TextOperations], formats: builtinTextFormats })
    ).toThrow("Duplicate text operation");
});

test("validates format declarations before they can render", () => {
    class UnknownOverride extends TextFormat {
        static $name = "wrong";
        static operations = { absent() {} };
    }

    class MissingWriter extends TextFormat {
        static $name = "missing";
        writeLiteral = null;
    }

    class Unnamed extends TextFormat {}

    class Duplicate extends TextFormat {
        static $name = " PLAIN ";
    }

    const make = (...formats) => new TextFormatter({ operations: [TextOperations], formats });

    expect(() => make({ plain: { ref: TextFormat } })).toThrow("Invalid text output format class");
    expect(() => make(UnknownOverride)).toThrow("Invalid text format override");
    expect(() => make(MissingWriter)).toThrow("Text format writeLiteral requires a synchronous callback");
    expect(() => make(Unnamed)).toThrow("Duplicate or invalid text output format name");
    expect(() => make(TextFormat, Duplicate)).toThrow("Duplicate or invalid text output format name");
});

test("uses the declared literal normalizer for direct rendering and composition", () => {
    const literal = {
        ...TextOperations.literal,
        ref: value => TextOperations.literal.ref(value).trim()
    };
    const formatter = new TextFormatter({ operations: [{ ...TextOperations, literal }], formats: builtinTextFormats });
    const { fmt } = formatter.helpers;

    expect(formatter.render(" value ", false)).toBe("value");
    expect(fmt(false)`${" value "}`).toBe("value");
    expect(formatter.helpers.literal(" value ").render(false)).toBe("value");
});

test("enforces the same literal result and synchronous callback contracts for derived formatters", () => {
    const literal = { ...TextOperations.literal, ref: value => ({ value }) };
    const formatter = new TextFormatter({ operations: [{ ...TextOperations, literal }], formats: builtinTextFormats });

    expect(() => formatter.render("x", false)).toThrow("Literal normalization must return a string");
    expect(() => formatter.helpers.literal("x")).toThrow("Literal normalization must return a string");

    const badge = { kind: TextKinds.inline, ref: value => value, emit: async () => {} };

    expect(() => new TextFormatter({ operations: [TextOperations, { badge }], formats: builtinTextFormats })).toThrow(
        "Text operation requires a synchronous callback"
    );

    const emitsLater = { ...badge, emit: () => Promise.reject(new UtilError("late")) };
    const derived = new TextFormatter({
        operations: [TextOperations, { badge: emitsLater }],
        formats: builtinTextFormats
    });

    expect(() => derived.helpers.badge("x").render(false)).toThrow("Text operation must be synchronous");
});

test("draws tables using portable text in a catalogue with a custom output", () => {
    class TerminalText extends TextFormat {
        static $name = "terminal";

        static operations = {
            bold(value, out) {
                out.syntax("<");
                out.value(value);
                out.syntax(">");
            }
        };
    }

    const formatter = new TextFormatter({
        operations: [TextOperations],
        formats: [TerminalText]
    });
    const { bold, table, variant } = formatter.helpers;
    const cell = variant({ [TextFormats.plain]: bold("ore"), terminal: "native" });

    expect(bold("ore").render("terminal")).toBe("<ore>");
    expect(JSON.stringify({ value: bold("ore") })).toBe('{"value":"ore"}');
    expect(table([[cell]], { header: [["Item"]] }).render("terminal")).toBe("╭────╮\n│Item│\n├────┤\n│ore │\n╰────╯");
});

test("normalizes selectors, rich targets and variant keys against the same format names", () => {
    class TerminalText extends TextFormat {
        static $name = "Terminal";

        static operations = {
            verbatim({ markup }, out) {
                out.syntax(`${out.mode}: ${markup}`);
            }
        };
    }

    const formatter = new TextFormatter({
        operations: [TextOperations],
        formats: [builtinTextFormats, TerminalText]
    });
    const { fmt, rich, variant } = formatter.helpers;

    const markup = rich(" Terminal ", "<native>", { fallback: "portable" });
    const text = fmt`${markup} ${variant({ " TERMINAL ": 42, " DEFAULT ": 1 })}`;
    expect(text.render(" terminal ")).toBe("<native> 42");
    expect(fmt(" TERMINAL ")`${text}`).toBe("<native> 42");
    expect(text.render(false)).toBe("portable 1");
    expect(formatter.helpers.verbatim("x").render("terminal")).toBe("Terminal: x");
    expect(helpers.bold("ok").render(true)).toBe("**ok**");
    expect(() => text.render("missing")).toThrow("Unknown text output format");
    expect(() => rich(" ", "invalid")).toThrow("Rich text requires a format name");
    expect(() => variant({ terminal: "one", " TERMINAL ": "two" })).toThrow("Duplicate or invalid");
});

test("composes verbatim and format-specific markup with escaped values", () => {
    const { fmt, TextFormats, rich, richBlock, verbatim } = helpers;
    const text = fmt`value ${"_literal_"}, ${verbatim("**raw**")}, ${rich(TextFormats.discord, "__native__")}`;

    expect(text.render(true)).toBe("value \\_literal\\_, **raw**, __native__");
    expect(text.render(false)).toBe("value _literal_, **raw**, __native__");
    expect(fmt`before ${richBlock(TextFormats.discord, "**block**")} after`.render(true)).toBe(
        "before \n**block**\n after"
    );
});

test("keeps native markup scoped and closes styles across verbatim paragraphs", () => {
    const { bold, rich, verbatim } = helpers;

    expect(bold(verbatim("a\n\nb")).render(true)).toBe("**a**\n\n**b**");
    expect(bold(verbatim("a\r\n \r\nb")).render(true)).toBe("**a**\r\n \r\n**b**");
    const value = bold(rich(TextFormats.discord, "a\n\nb", { fallback: "plain" }));
    expect(value.render(true)).toBe("**a**\n\n**b**");
    expect(value.render(false)).toBe("plain");
});

test("keeps a safe prefix of a multiline bounded quote", () => {
    expect(helpers.quote("one\ntwo\nvery long tail").render(true, 15)).toBe("> one\n> two\n...");
});

test("stops a bounded render after overflow and preserves atomic output", () => {
    let calls = 0;
    const badge = {
        kind: TextKinds.inline,
        ref: value => value,
        emit(value, out) {
            calls++;
            out.syntax(value);
        }
    };

    const formatter = new TextFormatter({ operations: [TextOperations, { badge }], formats: builtinTextFormats });
    const { fmt, badge: makeBadge, link } = formatter.helpers;
    const value = fmt`Hello ${link("label", "https://example.com")}${makeBadge("unvisited")}`;

    expect(value.render(true, 12)).toBe("Hello ...");
    expect(calls).toBe(0);
    expect(value.render(true)).toBe("Hello [label](https://example.com/)unvisited");
    expect(calls).toBe(1);
});

test("reuses portable writers at each table projection depth and isolates separate renders", () => {
    const createWriter = vi.spyOn(TextFormat.prototype, "createWriter");

    try {
        const formatter = new TextFormatter({ operations: [CoreTextOperations], formats: TextFormat });
        const { bold, table } = formatter.helpers;
        const nested = table([[bold("nested")]]);
        const value = table([
            [nested, bold("next")],
            [bold("third"), nested]
        ]);

        const output = value.render("plain");
        expect(output.match(/nested/g)).toHaveLength(2);
        expect(output).toContain("next");
        expect(output).toContain("third");
        expect(createWriter).toHaveBeenCalledTimes(3);

        expect(value.render("plain")).toBe(output);
        expect(createWriter).toHaveBeenCalledTimes(6);
    } finally {
        createWriter.mockRestore();
    }
});

test("rejects asynchronous format hooks without corrupting synchronous rendering", () => {
    class AsyncLiteral extends TextFormat {
        static $name = "asyncLiteral";
        async writeLiteral(text) {
            return text;
        }
    }

    class AsyncWriter extends TextFormat {
        static $name = "asyncWriter";
        async createWriter() {}
    }

    class LateLiteral extends TextFormat {
        static $name = "lateLiteral";
        writeLiteral() {
            return Promise.reject(new UtilError("late"));
        }
    }

    class LateWriter extends TextFormat {
        static $name = "lateWriter";
        createWriter() {
            return Promise.resolve(null);
        }
    }

    class CapitalizeLiteral extends TextFormat {
        static $name = "capitalizeLiteral";
        prefix = ":";

        writeLiteral(text) {
            return this.prefix + text.toUpperCase();
        }

        createWriter(...args) {
            return super.createWriter(...args);
        }
    }

    class LateOverride extends TextFormat {
        static $name = "lateOverride";
        static operations = {
            literal: () => Promise.resolve()
        };
    }

    const make = (...formats) => new TextFormatter({ operations: [TextOperations], formats });

    expect(() => make(AsyncLiteral)).toThrow("Text format writeLiteral requires a synchronous callback");
    expect(() => make(AsyncWriter)).toThrow("Text format createWriter requires a synchronous callback");
    expect(() => make(LateLiteral).render("text", "lateLiteral")).toThrow(
        "Text format writeLiteral must be synchronous"
    );
    expect(() => make(LateWriter).render("text", "lateWriter")).toThrow("Text format createWriter must be synchronous");
    expect(() => make(LateOverride).render("text", "lateOverride")).toThrow("Text operation must be synchronous");
    expect(make(CapitalizeLiteral).render("text", "capitalizeLiteral")).toBe(":TEXT");
});
