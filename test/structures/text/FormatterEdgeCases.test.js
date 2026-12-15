import { describe, expect, test } from "vitest";

import TextFormatter from "../../../src/structures/text/TextFormatter.js";
import TextOperations from "../../../src/structures/text/TextOperations.js";
import builtinTextFormats from "../../../src/structures/text/formats/index.js";
import TextKinds from "../../../src/structures/text/TextKinds.js";
import {
    TextFormats,
    bold,
    channelMention,
    code,
    codeBlock,
    commandMention,
    emoji,
    fmt,
    heading,
    indent,
    italic,
    keyValues,
    link,
    list,
    paragraphs,
    quote,
    richBlock,
    roleMention,
    spoiler,
    strike,
    subtext,
    timestamp,
    underline,
    url,
    userMention,
    variant,
    verbatim
} from "../../../src/structures/text/format.js";

import UtilError from "../../../src/errors/UtilError.js";

describe("formatter edge cases", () => {
    test("handles CRLF line breaks consistently across prefixes, breaks, and line tracking", () => {
        expect(indent("a\r\n\r\nb").render(false)).toBe("    a\r\n\r\n    b");
        expect(list(["a\r\n\r\nb"]).render(true)).toBe("- a\r\n\r\n  b");
        expect(quote("a\r\n\r\nb").render(true)).toBe("> a\r\n> \r\n> b");
        expect(keyValues([["Key", "a\r\n\r\nb"]]).render(false)).toBe("Key: a\r\n\r\n    b");
        expect(keyValues([["Body", codeBlock("return 1;", "js")]], { boldLabels: true }).render(true)).toBe(
            "**Body**:\n```js\nreturn 1;\n```"
        );
        expect(keyValues([["Body", codeBlock("return 1;", "js")]], { boldLabels: true }).render(false)).toBe(
            "Body:\nreturn 1;"
        );

        expect(fmt`${heading("H")}\r\nbody`.render(false)).toBe("H\r\nbody");
        expect(fmt`${verbatim("a\r\n\r\n")}${heading("H")}`.render(true)).toBe("a\r\n\r\n# H");
        expect(paragraphs(["a\r\n\r\n", "b"]).render(false)).toBe("a\r\n\r\nb");
    });

    test("keeps parenthesized URLs uncorrupted in Discord literals while stopping at outer delimiters", () => {
        const wiki = "https://en.wikipedia.org/wiki/C_(programming_language)";
        const nested = "https://example.com/a_(b_(c_d))";

        expect(fmt`See ${wiki}`.render(true)).toBe(`See ${wiki}`);
        expect(fmt`(${wiki}) and ${nested}`.render(true)).toBe(`(${wiki}) and ${nested}`);
        expect(fmt`(https://example.com/a_b)`.render(true)).toBe("(https://example.com/a_b)");
        expect(fmt`**https://example.com/a_b**`.render(true)).toBe("\\*\\*https://example.com/a_b\\*\\*");

        const unclosed = `https://example.com/${"(a".repeat(200)}`;
        expect(fmt`${unclosed}`.render(true)).toContain("https://example.com/");
    });

    test("escapes Discord line-start markers after inline elements and before LF or CRLF", () => {
        expect(fmt`${bold("hi")}\n# danger\n> quote\n- item\n1. one\n1) two`.render(true)).toBe(
            "**hi**\n\\# danger\n\\> quote\n\\- item\n1\\. one\n1\\) two"
        );
        expect(fmt`${bold("hi")} - mid > still`.render(true)).toBe("**hi** - mid > still");

        expect(fmt`a\n>\nb\n-\nc\r\n>\r\nd\r\n1.\r\n1)\r\n#\r\ne`.render(true)).toBe(
            "a\n\\>\nb\n\\-\nc\r\n\\>\r\nd\r\n1\\.\r\n1\\)\r\n\\#\r\ne"
        );
        expect(fmt`1) first\n  2) second\n\t+ plus\n>>> block`.render(true)).toBe(
            "1\\) first\n  2\\) second\n\t\\+ plus\n\\>>> block"
        );
        expect(fmt`${"a|"}${bold("b")}${"|c"} d|e ||f||`.render(true)).toBe("a\\|**b**\\|c d|e \\|\\|f\\|\\|");
        expect(fmt`<https://example.com> <@123> a<b>c > q\n<a\n> q`.render(true)).toBe(
            "\\<https://example.com\\> \\<@123\\> a\\<b\\>c > q\n\\<a\n\\> q"
        );
    });

    test("preserves unbroken outer styles and valid links across whitespace boundaries in Discord", () => {
        expect(bold(link(" foo ", "https://example.com")).render(true)).toBe("**[ foo ](https://example.com/)**");
        expect(bold(link(fmt`a ${italic("b")} c`, "https://example.com")).render(true)).toBe(
            "**[a *b* c](https://example.com/)**"
        );
        expect(bold(fmt`a ${italic("b")} c`).render(true)).toBe("**a *b* c**");
        expect(bold(fmt`a ${bold("b")} c`).render(true)).toBe("**a b c**");
        expect(bold(fmt`${italic("a ")}b`).render(true)).toBe("***a* b**");
        expect(fmt`${bold("a ")}b`.render(true)).toBe("**a** b");
        expect(bold("  a  ").render(true)).toBe("  **a**  ");
        expect(bold("   ").render(true)).toBe("   ");
        expect(bold("").render(true)).toBe("");
        expect(bold(fmt`a ${verbatim("   ")} b`).render(true)).toBe("**a     b**");
        expect(quote(bold("a ")).render(true)).toBe("> **a** ");
        expect(list([bold("a "), "b"]).render(true)).toBe("- **a** \n- b");
        expect(bold(fmt`a\n${italic("# b")}`).render(true)).toBe("**a**\n***\\# b***");
        expect(bold(verbatim("a \r\n \r\n b")).render(true)).toBe("**a** \r\n \r\n **b**");
        expect(bold(fmt`a ${code("x")} c`).render(true)).toBe("**a `x` c**");
    });

    test("enforces tight bounds without splitting escapes, surrogates, styles, or links", () => {
        for (let limit = 0; limit <= 16; limit++) {
            const nested = underline(bold(italic("abcdef"))).render(true, limit);
            expect(nested.length).toBeLessThanOrEqual(limit);
        }

        expect(underline(bold(italic("abcdef"))).render(true, 14)).toBe("__***a***__...");
        expect(fmt`a*b*`.render(true, 4)).toBe("a...");
        expect(fmt`a*b*`.render(true, 5)).toBe("a...");
        expect(fmt`😀abc`.render(true, 4)).toBe("...");
        expect(fmt`a😀😀x`.render(true, 5)).toBe("a...");
        expect(fmt`${"\\"}😀abc`.render(true, 6)).toBe("\\\\...");
        expect(fmt`${"\\\\"}😀`.render(true, 6)).toBe("\\\\\\\\😀");
        expect(fmt`${"\\\\"}😀x`.render(true, 6)).toBe("\\\\...");
        expect(quote(bold("abcdef")).render(true, 10)).toBe("> **a**...");
        expect(quote("abcdef").render(true, 5)).toBe("...");
        expect(quote("a").render(true, 2)).toBe("..");
        expect(fmt`${bold("a ")}${"x".repeat(20)}`.render(true, 9)).toBe("**a** ...");
        expect(fmt`hi ${link("Docs", "https://example.com")}tail`.render(true, 10)).toBe("hi ...");

        expect(() => fmt`ok`.render(true, -1)).toThrow(UtilError);
        expect(() => fmt`ok`.render(true, 1.5)).toThrow(UtilError);
        expect(() => fmt`ok`.render(true, NaN)).toThrow(UtilError);
    });

    test("handles code, links, variants, and pooled plain projections across error recovery", () => {
        expect(code("`a").render(true)).toBe("\\`a");
        expect(code("a`").render(true)).toBe("a\\`");
        expect(code("a\nb").render(true)).toBe("a\nb");
        expect(codeBlock("a\n```b", "js").render(true)).toBe("```js\na\n``\u200b`b\n```");
        expect(codeBlock("````", "ts").render(true)).toBe("```ts\n``\u200b``\n```");
        expect(codeBlock("`````").render(true)).toBe("```\n``\u200b``\u200b`\n```");
        expect(codeBlock("a\n```b", "js").render(false)).toBe("a\n```b");
        expect(subtext("note").render(true)).toBe("-# note");
        expect(strike(spoiler(underline("x"))).render(true)).toBe("||~~__x__~~||");
        expect(link("Docs", "HTTP://EXAMPLE.COM/a_(b)?x=1").render(true)).toBe(
            "[Docs](http://example.com/a_%28b%29?x=1)"
        );
        expect(url("https://example.com/a_(b)", { preview: false }).render(true)).toBe(
            "<https://example.com/a_%28b%29>"
        );

        expect(variant({ toString: "bad" }, "safe").render("plain")).toBe("safe");
        expect(() => bold(variant({ [TextFormats.discord]: quote("block") }, "inline"))).toThrow(UtilError);
        expect(paragraphs(["   ", variant({ [TextFormats.discord]: "" }, "plain"), "end"]).render(true)).toBe("end");
        expect(paragraphs([richBlock(TextFormats.discord, "raw", { fallback: "fb" }), "next"]).render(false)).toBe(
            "fb\n\nnext"
        );

        const exploding = {
            kind: TextKinds.inline,
            ref: value => value,
            emit(value, out) {
                out.prefix("!!", "!!", () => {
                    throw new UtilError("boom");
                });
            }
        };
        const formatter = new TextFormatter({
            operations: [TextOperations, { exploding }],
            formats: builtinTextFormats
        });

        expect(() => formatter.helpers.table([[formatter.helpers.exploding("x")]]).render(true)).toThrow("boom");
        expect(formatter.helpers.table([[formatter.helpers.bold("clean")]]).render(true)).toContain("clean");

        const id = "123456789012345678";
        expect(timestamp(0, "R").render(true)).toBe("<t:0:R>");
        expect(userMention(id, "Nick").render(true)).toBe(`<@${id}>`);
        expect(roleMention(id).render(false)).toBe(`@${id}`);
        expect(channelMention(id).render(false)).toBe(`#${id}`);
        expect(commandMention("tag info", id).render(false)).toBe("/tag info");
        expect(emoji("wave", id).render(true)).toBe(`<:wave:${id}>`);
        expect(() => timestamp(0, "invalid")).toThrow(UtilError);
        expect(() => commandMention("too many command path words", id)).toThrow(UtilError);
        expect(() => emoji("x", id)).toThrow(UtilError);
    });
});
