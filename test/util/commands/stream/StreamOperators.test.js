import { describe, expect, test } from "vitest";

import StreamOperators from "../../../../src/util/commands/stream/StreamOperators.js";
import StreamOperatorRegistry from "../../../../src/util/commands/stream/StreamOperatorRegistry.js";
import StreamStep from "../../../../src/structures/stream/StreamStep.js";
import StreamPipeline from "../../../../src/util/commands/stream/StreamPipeline.js";

import UtilError from "../../../../src/errors/UtilError.js";

describe("StreamOperators", () => {
    test("exports frozen operator definitions", () => {
        expect(Array.isArray(StreamOperators)).toBe(true);
        expect(Object.isFrozen(StreamOperators)).toBe(true);

        expect(StreamOperators[0].name).toBe("echo");

        const names = StreamOperators.map(op => op.name);
        expect(names).toContain("echo");
        expect(names).toContain("unembed");
        expect(names).toContain("unescape");
        expect(names).toContain("trim");
        expect(names).toContain("lower");
        expect(names).toContain("upper");
        expect(names).toContain("head");
        expect(names).toContain("tail");
    });
});

describe("StreamOperatorRegistry", () => {
    test("has all built-in operators", () => {
        const names = StreamOperatorRegistry.getNames();

        expect(names).toContain("echo");
        expect(names).toContain("unembed");
        expect(names).toContain("unescape");
        expect(names).toContain("trim");
        expect(names).toContain("lower");
        expect(names).toContain("upper");
        expect(names).toContain("head");
        expect(names).toContain("tail");
    });

    test("register and unregister custom operators", async () => {
        expect(() => StreamOperatorRegistry.register("", () => {})).toThrow(UtilError);
        expect(() => StreamOperatorRegistry.register("foo", null)).toThrow(UtilError);

        StreamOperatorRegistry.register("customReverse", input => String(input).split("").reverse().join(""));
        expect(StreamOperatorRegistry.has("customReverse")).toBe(true);

        const out = await StreamOperatorRegistry.execute("customReverse", "abc");
        expect(out).toBe("cba");

        expect(StreamOperatorRegistry.unregister("customReverse")).toBe(true);
        expect(StreamOperatorRegistry.has("customReverse")).toBe(false);
    });

    test("register supports operator objects with name and execute", async () => {
        StreamOperatorRegistry.register({
            name: "customDouble",
            execute: input => `${input}${input}`
        });
        expect(StreamOperatorRegistry.has("customDouble")).toBe(true);

        const out = await StreamOperatorRegistry.execute("customDouble", "hi");
        expect(out).toBe("hihi");

        expect(StreamOperatorRegistry.unregister("customDouble")).toBe(true);
    });

    test("executing unknown operator throws UtilError", async () => {
        await expect(StreamOperatorRegistry.execute("nonexistent", "input")).rejects.toThrow(UtilError);
    });

    test("echo operator prints text args or piped input", async () => {
        expect(await StreamOperatorRegistry.execute("echo", "", "hello world")).toBe("hello world");
        expect(await StreamOperatorRegistry.execute("echo", "hello world")).toBe("hello world");
        expect(await StreamOperatorRegistry.execute("echo", "piped text", "")).toBe("piped text");
        expect(await StreamOperatorRegistry.execute("echo", "world", "hello $!")).toBe("hello world!");

        const pipeline = StreamPipeline.parse("echo hello world > upper");
        expect(await pipeline.execute()).toBe("HELLO WORLD");
    });

    test("lower and upper operators", async () => {
        expect(await StreamOperatorRegistry.execute("lower", "HELLO WORLD")).toBe("hello world");
        expect(await StreamOperatorRegistry.execute("upper", "hello world")).toBe("HELLO WORLD");
    });

    test("trim operator", async () => {
        expect(await StreamOperatorRegistry.execute("trim", "   hello world   \n")).toBe("hello world");
    });

    test("unescape operator removes markdown escapes", async () => {
        expect(await StreamOperatorRegistry.execute("unescape", "\\*bold\\* and \\_italic\\_")).toBe(
            "*bold* and _italic_"
        );
        expect(await StreamOperatorRegistry.execute("unescape", "no escapes")).toBe("no escapes");
    });

    test("head operator extracts leading lines", async () => {
        const text = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12";

        const def = await StreamOperatorRegistry.execute("head", text);
        expect(def.split("\n")).toHaveLength(10);
        expect(def).toBe("1\n2\n3\n4\n5\n6\n7\n8\n9\n10");

        const custom = await StreamOperatorRegistry.execute("head", text, "3");
        expect(custom).toBe("1\n2\n3");

        const flag = await StreamOperatorRegistry.execute("head", text, "-n 2");
        expect(flag).toBe("1\n2");
    });

    test("tail operator extracts trailing lines", async () => {
        const text = "1\n2\n3\n4\n5";

        const custom = await StreamOperatorRegistry.execute("tail", text, "2");
        expect(custom).toBe("4\n5");

        const flag = await StreamOperatorRegistry.execute("tail", text, "-n 3");
        expect(flag).toBe("3\n4\n5");
    });

    test("unembed operator extracts embed text from input", async () => {
        const embedObj = {
            embeds: [
                {
                    title: "Test Title",
                    description: "Test Description"
                }
            ]
        };

        const out = await StreamOperatorRegistry.execute("unembed", embedObj);
        expect(out).toContain("Test Title");
        expect(out).toContain("Test Description");

        const jsonOut = await StreamOperatorRegistry.execute("unembed", JSON.stringify(embedObj));
        expect(jsonOut).toContain("Test Title");
        expect(jsonOut).toContain("Test Description");

        const plainOut = await StreamOperatorRegistry.execute("unembed", "plain string");
        expect(plainOut).toBe("plain string");
    });

    test("unembed operator outputs only text and excludes URLs", async () => {
        const embedWithUrls = {
            embeds: [
                {
                    title: "Embed Title",
                    url: "https://example.com/title-url",
                    description: "Embed Description",
                    author: {
                        name: "Author Name",
                        icon_url: "https://example.com/author-icon.png"
                    },
                    thumbnail: {
                        url: "https://example.com/thumb.png"
                    },
                    image: {
                        url: "https://example.com/image.png"
                    },
                    footer: {
                        text: "Footer Text",
                        icon_url: "https://example.com/footer-icon.png"
                    }
                }
            ]
        };

        const out = await StreamOperatorRegistry.execute("unembed", embedWithUrls);
        expect(out).toContain("Embed Title");
        expect(out).toContain("Embed Description");
        expect(out).toContain("Author Name");
        expect(out).toContain("Footer Text");
        expect(out).not.toContain("https://");
        expect(out).not.toContain("example.com");

        const urlInput = await StreamOperatorRegistry.execute(
            "unembed",
            "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
        );
        expect(urlInput).toBe("");
    });

    test("unembed operator extracts embeds from input msg.embeds", async () => {
        const mockMsg = {
            embeds: [
                {
                    title: "Msg Title",
                    description: "Msg Description"
                }
            ]
        };

        const out = await StreamOperatorRegistry.execute("unembed", "", "", mockMsg);
        expect(out).toContain("Msg Title");
        expect(out).toContain("Msg Description");
    });

    test("unembed operator extracts embeds from referenced message in msg.reference", async () => {
        const mockMsg = {
            embeds: [],
            reference: {
                messageId: "replyMsg123"
            },
            channel: {
                messages: {
                    cache: new Map([
                        [
                            "replyMsg123",
                            {
                                embeds: [
                                    {
                                        title: "Replied Embed Title",
                                        description: "Replied Embed Description"
                                    }
                                ]
                            }
                        ]
                    ])
                }
            }
        };

        const out = await StreamOperatorRegistry.execute("unembed", "", "", mockMsg);
        expect(out).toContain("Replied Embed Title");
        expect(out).toContain("Replied Embed Description");
    });

    test("unembed operator works end-to-end via StreamStep with msg in options", async () => {
        const step = StreamStep.parse("unembed"),
            mockMsg = {
                embeds: [
                    {
                        title: "Pipeline Embed",
                        description: "From values.msg"
                    }
                ]
            };

        const out = await step.execute("", { values: { msg: mockMsg } });
        expect(out).toContain("Pipeline Embed");
        expect(out).toContain("From values.msg");
    });

    test("head and tail handle numeric and string line counts", async () => {
        const input = "1\n2\n3\n4\n5";

        expect(await StreamOperatorRegistry.execute("head", input, 2)).toBe("1\n2");
        expect(await StreamOperatorRegistry.execute("head", input, "-n 3")).toBe("1\n2\n3");
        expect(await StreamOperatorRegistry.execute("tail", input, 2)).toBe("4\n5");
        expect(await StreamOperatorRegistry.execute("tail", input, "-n 3")).toBe("3\n4\n5");
    });

    test.each(["head", "tail"])("%s uses whole counts and handles empty input", async name => {
        const lines = Array.from({ length: 12 }, (_, i) => String(i + 1));
        const input = lines.join("\n");
        const expected = (name === "head" ? lines.slice(0, 10) : lines.slice(-10)).join("\n");

        for (const count of [undefined, "", "prefix2", "2.5", "-3", "-n 2 extra"]) {
            expect(await StreamOperatorRegistry.execute(name, input, count)).toBe(expected);
        }

        expect(await StreamOperatorRegistry.execute(name, input, " -n 0 ")).toBe("");
        expect(await StreamOperatorRegistry.execute(name, input, 0)).toBe("");
        expect(await StreamOperatorRegistry.execute(name, input, "20")).toBe(input);
        expect(await StreamOperatorRegistry.execute(name, "", "2")).toBe("");
    });

    test("composes head and tail with the same count contract", async () => {
        const input = "one\ntwo\nthree\nfour";

        await expect(StreamPipeline.parse("head 3 | tail -n 2 | upper").execute(input)).resolves.toBe("TWO\nTHREE");
        await expect(StreamPipeline.parse("head 3 | tail 0 | upper").execute(input)).resolves.toBe("");
    });

    test("regex operators support grep/replace safely with RE2", async () => {
        const lines = "Error: disk full\ninfo: ok\nWARN: slow\nerror: timeout";

        expect(await StreamOperatorRegistry.execute("grep", lines, "-i error")).toBe(
            "Error: disk full\nerror: timeout"
        );
        expect(await StreamOperatorRegistry.execute("grep", lines, "-iv error")).toBe("info: ok\nWARN: slow");
        expect(await StreamOperatorRegistry.execute("grep", "a.b\naxb", "-F a.b")).toBe("a.b");
        await expect(StreamOperatorRegistry.execute("grep", lines, "[invalid")).rejects.toThrow("Invalid grep pattern");

        expect(await StreamOperatorRegistry.execute("replace", "foo 1 bar 2", "\\d+ X")).toBe("foo X bar X");
        expect(await StreamOperatorRegistry.execute("replace", "foo 1 bar 2", '"\\d+" X')).toBe("foo X bar X");
        expect(await StreamOperatorRegistry.execute("replace", "Foo foo", "/foo/baz/gi")).toBe("baz baz");
        await expect(StreamOperatorRegistry.execute("replace", "abc", "/abc/def/z")).rejects.toThrow(
            "Invalid replace flags"
        );
    });

    test("line operators support slice, sort, uniq, reverse, and wc", async () => {
        expect(await StreamOperatorRegistry.execute("slice", "a\nb\nc\nd", "1 3")).toBe("b\nc");
        expect(await StreamOperatorRegistry.execute("slice", "a\nb\nc\nd", "-2")).toBe("c\nd");

        expect(await StreamOperatorRegistry.execute("sort", "10\n2\n30", "-n")).toBe("2\n10\n30");
        expect(await StreamOperatorRegistry.execute("sort", "b\nA\nc", "-ir")).toBe("c\nb\nA");

        expect(await StreamOperatorRegistry.execute("uniq", "a\na\nb\nA\na", "-ci")).toBe("2 a\n1 b\n2 A");
        expect(await StreamOperatorRegistry.execute("reverse", "1\n2\n3")).toBe("3\n2\n1");

        expect(await StreamOperatorRegistry.execute("wc", "one two\nthree", "-l")).toBe("2");
        expect(await StreamOperatorRegistry.execute("wc", "one two\nthree", "-w")).toBe("3");
        expect(await StreamOperatorRegistry.execute("wc", "one two\nthree", "-c")).toBe("13");
        expect(await StreamOperatorRegistry.execute("wc", "one two\nthree")).toBe("2 lines, 3 words, 13 chars");
    });

    test("data operators support safe json paths, keys, and Table formats", async () => {
        const data = {
            items: [
                { id: 1, name: "Steel" },
                { id: 2, name: "Iron" }
            ],
            meta: { ok: true }
        };

        expect(await StreamOperatorRegistry.execute("json", JSON.stringify(data), "$.items[1].name")).toBe("Iron");
        expect(await StreamOperatorRegistry.execute("json", JSON.stringify(data), "items.0.id")).toBe("1");
        expect(await StreamOperatorRegistry.execute("json", JSON.stringify(data), "missing.path")).toBe("");
        await expect(StreamOperatorRegistry.execute("json", "{}", "__proto__.polluted")).rejects.toThrow(
            "Forbidden JSON path segment"
        );
        await expect(StreamOperatorRegistry.execute("json", "{}", "constructor.name")).rejects.toThrow(
            "Forbidden JSON path segment"
        );

        expect(await StreamOperatorRegistry.execute("keys", JSON.stringify(data))).toBe("items\nmeta");
        await expect(StreamOperatorRegistry.execute("keys", "[1,2]")).rejects.toThrow("JSON object");

        const itemsJson = JSON.stringify(data.items);
        expect(await StreamOperatorRegistry.execute("table", itemsJson, "csv")).toBe("id,name\r\n1,Steel\r\n2,Iron");
        expect(await StreamOperatorRegistry.execute("table", itemsJson, "md")).toContain("| id | name |");
        expect(await StreamOperatorRegistry.execute("table", itemsJson, "json")).toContain('"Steel"');
        expect(await StreamOperatorRegistry.execute("table", '[["a","b"],[1,2]]', "csv --no-header")).toBe(
            "a,b\r\n1,2"
        );
        await expect(StreamOperatorRegistry.execute("table", itemsJson, "bogus")).rejects.toThrow(
            "Unknown table format"
        );
    });

    test("step 0 passes args as options instead of input when argsAsInput is false", async () => {
        expect(StreamOperatorRegistry.getDescriptor("grep").argsAsInput).toBe(false);
        expect(StreamOperatorRegistry.getDescriptor("echo").argsAsInput).toBe(true);

        const out = await StreamPipeline.parse("grep -i ok").execute("");
        expect(out).toBe("");
    });
});
