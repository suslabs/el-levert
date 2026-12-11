import { expect, test } from "vitest";

import TextFormatter from "../../../src/structures/text/TextFormatter.js";
import TextOperations from "../../../src/structures/text/TextOperations.js";
import TextFormats from "../../../src/structures/text/TextFormats.js";
import TextFormat from "../../../src/structures/text/TextFormat.js";
import TextKinds from "../../../src/structures/text/TextKinds.js";
import * as helpers from "../../../src/structures/text/format.js";

import UtilError from "../../../src/errors/UtilError.js";

test("exports each declared operation through the generated entry point", () => {
    expect(Object.keys(helpers).sort()).toEqual(["fmt", ...Object.keys(TextOperations)].sort());
});

test("binds declared operations and output formats to the same dispatcher", () => {
    const { bold } = helpers;
    const calls = { normalize: 0, emit: 0 };
    const custom = {
        badge: {
            kind: TextKinds.inline,
            ref(value) {
                calls.normalize++;
                return this.inline(value);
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
        static operations = {
            badge(value, out) {
                out.syntax("<");
                out.value(value);
                out.syntax(">");
            }
        };
    }

    class UppercaseText extends TextFormat {
        static operations = {
            literal(text, out) {
                out.literal(text.toUpperCase());
            }
        };
    }

    const formatter = new TextFormatter({
        operations: [TextOperations, custom],
        formats: [TextFormats, { terminal: { ref: TerminalText }, uppercase: { ref: UppercaseText } }]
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

    const table = formatter.helpers.table({ name: badge("Name") }, { name: [badge("Value")] });
    const plainTable = table.render(false);
    expect(table.render(true)).toBe("```\n" + plainTable + "\n```");
    expect(calls).toEqual({ normalize: 3, emit: 6 });

    const standard = new TextFormatter({ operations: [TextOperations], formats: [TextFormats] });
    expect(() => standard.render(value, "plain")).toThrow(UtilError);
    expect(() => new TextFormatter({ operations: [TextOperations, TextOperations], formats: [TextFormats] })).toThrow(
        "Duplicate text operation"
    );
});

test("validates format declarations before they can render", () => {
    class UnknownOverride extends TextFormat {
        static operations = { absent() {} };
    }

    class MissingWriter extends TextFormat {
        writeLiteral = null;
    }

    expect(() => new TextFormatter({ operations: [TextOperations], formats: [{}] })).toThrow(UtilError);
    expect(
        () => new TextFormatter({ operations: [TextOperations], formats: [{ wrong: { ref: UnknownOverride } }] })
    ).toThrow("Invalid text format override");
    expect(
        () => new TextFormatter({ operations: [TextOperations], formats: [{ wrong: { ref: MissingWriter } }] })
    ).toThrow("Invalid text output format writer");
});

test("uses the declared literal normalizer for direct rendering and composition", () => {
    const literal = {
        ...TextOperations.literal,
        ref: value => TextOperations.literal.ref(value).trim()
    };
    const formatter = new TextFormatter({ operations: [{ ...TextOperations, literal }], formats: [TextFormats] });
    const { fmt } = formatter.helpers;

    expect(formatter.render(" value ", false)).toBe("value");
    expect(fmt(false)`${" value "}`).toBe("value");
    expect(formatter.helpers.literal(" value ").render(false)).toBe("value");
});

test("enforces the same literal result and synchronous callback contracts for derived formatters", () => {
    const literal = { ...TextOperations.literal, ref: value => ({ value }) };
    const formatter = new TextFormatter({ operations: [{ ...TextOperations, literal }], formats: [TextFormats] });

    expect(() => formatter.render("x", false)).toThrow("Literal normalization must return a string");
    expect(() => formatter.helpers.literal("x")).toThrow("Literal normalization must return a string");

    const badge = { kind: TextKinds.inline, ref: value => value, emit: async () => {} };

    expect(() => new TextFormatter({ operations: [TextOperations, { badge }], formats: [TextFormats] })).toThrow(
        "Text operation requires a synchronous callback"
    );

    const emitsLater = { ...badge, emit: () => Promise.reject(new UtilError("late")) };
    const derived = new TextFormatter({ operations: [TextOperations, { badge: emitsLater }], formats: [TextFormats] });

    expect(() => derived.helpers.badge("x").render(false)).toThrow("Text operation must be synchronous");
});

test("draws tables using portable text in a catalogue with a custom output", () => {
    class TerminalText extends TextFormat {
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
        formats: [{ terminal: { ref: TerminalText } }]
    });
    const { bold, table, variant } = formatter.helpers;
    const cell = variant({ plain: bold("ore"), terminal: "native" });

    expect(bold("ore").render("terminal")).toBe("<ore>");
    expect(JSON.stringify({ value: bold("ore") })).toBe('{"value":"ore"}');
    expect(table({ name: "Item" }, { name: [cell] }).render("terminal")).toBe("┌────┐\n│Item│\n├────┤\n│ore │\n└────┘");
});
