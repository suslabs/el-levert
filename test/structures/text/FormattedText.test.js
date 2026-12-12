import { describe, expect, test } from "vitest";

import { TextFormats } from "../../../src/structures/text/TextFormats.js";
import {
    fmt,
    bold,
    italic,
    code,
    codeBlock,
    heading,
    quote,
    list,
    join,
    item,
    table,
    link,
    timestamp,
    number,
    size,
    duration,
    rich,
    userMention,
    variant,
    paragraphs,
    indent,
    keyValues,
    subtext,
    underline,
    strike,
    spoiler,
    emoji,
    url,
    date,
    shortDuration,
    roleMention,
    channelMention,
    commandMention
} from "../../../src/structures/text/format.js";

import Util from "../../../src/util/Util.js";
import DateUtil from "../../../src/util/date/DateUtil.js";

import UtilError from "../../../src/errors/UtilError.js";

describe("FormattedText", () => {
    test("keeps owned composition stable after the source list changes", () => {
        const parts = [bold("one")];
        const fragment = fmt`${join(parts, ", ")}`;
        parts.push("two");

        expect(fragment).not.toHaveProperty("data");
        expect(fragment.render(false)).toBe("one");
        expect(fragment.render(true)).toBe("**one**");
    });

    test("retains quote lines and empty list positions", () => {
        expect(quote(codeBlock("a\n\nb", "js")).render(true)).toBe("> ```js\n> a\n> \n> b\n> ```");
        expect(list(["a", "", "b"], { ordered: true }).render(false)).toBe("1. a\n2. \n3. b");
        expect(bold("a\n\nb").render(true)).toBe("**a**\n\n**b**");
        expect(() => link(bold("a\nb"), "https://example.com").render(true)).toThrow("Text must fit on one line");
    });

    test("fits encoded Discord text without splitting an escape, style, or link", () => {
        expect(fmt`x___*xyz`.render(true, 5)).toBe("x...");
        expect(bold("abcdef").render(true, 8)).toBe("**a**...");
        expect(join(["ok ", link("Docs", "https://example.com/")]).render(true, 14)).toBe("ok ...");
        expect(fmt`clean`.render(true, 5)).toBe("clean");
    });

    test("renders the same value as Discord or plain text without re-escaping a child", () => {
        const name = "*raid_[alpha]*";
        const detail = fmt`Tag ${bold(italic(name))}`;
        const text = fmt`${detail} has ${number(1234)} uses.`;

        expect(text.render(true)).toBe("Tag ***\\*raid\\_\\[alpha\\]\\**** has 1,234 uses.");
        expect(text.render("plain")).toBe("Tag *raid_[alpha]* has 1,234 uses.");
        expect(fmt(false)`${detail}`).toBe("Tag *raid_[alpha]*");
        expect(fmt(true)`${bold(bold("one"))}${bold("two")}`).toBe("**onetwo**");
        expect(italic(bold(underline("label"))).render(true)).toBe("__***label***__");
        expect(underline(bold(italic("label"))).render(true)).toBe("__***label***__");
    });

    test("keeps literal Markdown and split references inactive in Discord", () => {
        const name = "wolves";
        const text = fmt`- ${name}\n>${" quote"}\n${"10"}. label\n<@${"123456789012345678"}> [x](y)`;

        expect(text.render(true)).toBe("\\- wolves\n\\> quote\n10\\. label\n\\<@123456789012345678\\> \\[x\\](y)");
        expect(text.render(false)).toContain("<@123456789012345678> [x](y)");
    });

    test("handles code and links according to their own syntax", () => {
        expect(fmt(true)`Use ${code("x ** y")}`).toBe("Use `x ** y`");
        expect(code("a`b").render(true)).toBe("a\\`b");
        expect(codeBlock("const x = 1", "js").render(true)).toBe("```js\nconst x = 1\n```");
        expect(codeBlock("a```b").render(false)).toBe("a```b");
        expect(link("[Docs]", "https://example.com/a(b)?x=1#s").render(true)).toBe(
            "[\\[Docs\\]](https://example.com/a%28b%29?x=1#s)"
        );
        expect(url("https://example.com", { preview: false }).render(true)).toBe("<https://example.com/>");
    });

    test("uses shared block boundaries and nested list continuation", () => {
        const values = list([item("First\nnext", list(["child"])), "Second"], { ordered: true, start: 9 });
        const text = fmt`${heading("Title", 2)}${values}${quote("quoted\nagain")}done`;

        expect(text.render(true)).toBe("## Title\n9. First\n   next\n   - child\n10. Second\n> quoted\n> again\ndone");
        expect(text.render(false)).toBe("Title\n9. First\n    next\n    - child\n10. Second\nquoted\nagain\ndone");
        expect(paragraphs([subtext("small"), indent("indented")]).render(true)).toBe("-# small\n\n    indented");
        expect(keyValues([["Count", 2]], { boldLabels: true }).render(true)).toBe("**Count**: 2");
    });

    test("uses portable projections and existing canonical formats", () => {
        const ms = Date.UTC(2026, 11, 9);
        const text = fmt`${variant({ [TextFormats.discord]: bold("ok") }, "OK")} ${timestamp(ms)}`;

        expect(text.render(true)).toBe(`**ok** <t:${ms / 1000}>`);
        expect(text.render(false)).toBe(`OK ${DateUtil.formatDate(ms)}`);
        expect(date(ms).render(false)).toBe(DateUtil.formatDate(ms));
        expect(size(2048).render(false)).toBe(Util.formatSize(2048));
        expect(duration(2000).render(false)).toBe(Util.duration(2000, { format: true }));
        expect(shortDuration(2000).render(false)).toBe(Util.shortDuration(2000));
        const native = rich(TextFormats.discord, "**raw**", { fallback: "raw" });
        expect(native.render(true)).toBe("**raw**");
        expect(native.render(false)).toBe("raw");
        expect(fmt(true)`${underline("u")} ${strike("s")} ${spoiler("h")}`).toBe("__u__ ~~s~~ ||h||");
    });

    test("composes Discord references and canonical table text", () => {
        const id = "123456789012345678";

        expect(userMention(id, "Alex").render(false)).toBe("Alex");
        expect(userMention(id).render(true)).toBe(`<@${id}>`);
        expect(roleMention(id).render(true)).toBe(`<@&${id}>`);
        expect(channelMention(id).render(true)).toBe(`<#${id}>`);
        expect(commandMention("tools run", id).render(true)).toBe(`</tools run:${id}>`);
        expect(emoji("hello", id, { animated: true }).render(true)).toBe(`<a:hello:${id}>`);
        expect(emoji(`<a:hello:${id}>`).render(true)).toBe(`<a:hello:${id}>`);
        expect(emoji(`<:hello:${id}>`).render(false)).toBe(":hello:");
        expect(emoji(":information_source:").render(true)).toBe(":information_source:");
        expect(emoji("_text_").render(true)).toBe("\\_text\\_");

        const fragment = table([[bold("wolves"), number(1024)]], { header: [["Name", "Uses"]] });
        const plain = fragment.render(false);

        expect(plain).toContain("│wolves│1,024│");
        expect(fragment.render(true)).toBe("```\n" + plain + "\n```");
    });

    test("selects a variant or its explicit, declared, or empty default", () => {
        const values = { [TextFormats.discord]: bold("Discord"), default: "other" };

        expect(variant(values).render(true)).toBe("**Discord**");
        expect(variant(values).render(false)).toBe("other");
        expect(variant(values, 0).render(false)).toBe("0");
        expect(variant({ [TextFormats.discord]: "Discord" }).render(false)).toBe("");
    });

    test("rejects malformed inputs without guessing how to render them", () => {
        expect(() => fmt`${{ a: 1 }}`).toThrow(UtilError);
        expect(() => fmt("missing")).toThrow(UtilError);
        expect(() => bold(quote("block"))).toThrow(UtilError);
        expect(() => item("loose").render(true)).toThrow(UtilError);
        expect(() => link("invalid", "file:///tmp/test")).toThrow(UtilError);
        expect(() => heading("title", 4)).toThrow(UtilError);
        expect(() => list([], { start: 0 })).toThrow(UtilError);
        expect(() => list(["one", "two"], { start: Number.MAX_SAFE_INTEGER })).toThrow(UtilError);
        expect(() => codeBlock("body", "has spaces")).toThrow(UtilError);
        expect(() => table([["row"]], { style: "missing" })).toThrow(UtilError);
    });
});
