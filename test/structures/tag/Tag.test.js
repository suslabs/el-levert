import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Buffer } from "node:buffer";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

import DateUtil from "../../../src/util/date/DateUtil.js";

let runtime;
let Tag;
let TagTypes;
let TagBitField;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    const TagManager = (await import("../../../src/managers/database/TagManager.js")).default;
    runtime.client.tagManager = new TagManager(true);
    vi.spyOn(runtime.client.tagManager, "fetchUsage").mockResolvedValue(0);
    vi.spyOn(runtime.client.tagManager, "fetchAliases").mockResolvedValue([]);

    ({ default: Tag } = await import("../../../src/structures/tag/Tag.js"));
    ({ TagTypes } = await import("../../../src/structures/tag/TagTypes.js"));
    ({ default: TagBitField } = await import("../../../src/structures/tag/TagBitField.js"));
});

afterEach(async () => {
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("Tag", () => {
    test("uses the tag's shallow property defaults when called without options", () => {
        const tag = new Tag({ name: "text", body: "content" });
        const { shallowProps } = tag;

        expect(shallowProps()).toEqual(new Set(["body", "bin"]));
        expect(shallowProps({ keepBody: false, shallow: ["meta"] })).toEqual(new Set(["meta"]));
    });

    test("bridges tag data to the tag type object", () => {
        const scriptFilter = Tag.getFlag("script"),
            excludedScriptFilter = Tag.getFlag([false, "script"]);

        expect(scriptFilter).toBeInstanceOf(TagBitField);
        expect(scriptFilter.isEmpty()).toBe(false);
        expect(excludedScriptFilter.include).toBe(false);
        expect(() => Tag.getFlag("unknown")).toThrow("Unknown flag");

        const tag = new Tag({ name: "x", body: "x" });
        expect(Tag.from(tag)).toBe(tag);
        expect(Tag.from(null, true)).toBe(null);
        expect(Tag.normalizeMeta({ type: "ivm", language: "typescript" })).toEqual({
            version: "new",
            type: "ivm",
            language: "ts"
        });
        expect(() => new Tag({ name: "x", body: "x", meta: "unknown" })).toThrow("Invalid tag meta");
        expect(() => tag.setMeta(null)).toThrow("Invalid tag meta");
        expect(() => new Tag({ name: "x", body: "x", meta: { type: "unknown" } })).toThrow("Unknown type");
        expect(() => tag.setMeta({ type: "text", version: "unknown" })).toThrow("Unknown version");

        const stored = new Tag({ name: "stored", body: "x", type: Buffer.from([3]) });
        expect(stored.type).toBeInstanceOf(TagBitField);
        expect(stored.getData().type).toBe(3);
        expect(stored.getData("$").$type).toEqual(Buffer.from([3]));
    });

    test("delegates script type changes to the tag type object", () => {
        const tag = new Tag({ name: "script", body: "return 1", meta: { type: "ivm" } });

        expect(tag.isScript).toBe(true);
        tag.setScriptLanguage("ts");
        expect(tag.getScriptLanguage()).toBe("ts");
        tag.setScriptType(TagTypes.defaults.type);

        expect(tag.isScript).toBe(false);
        expect(tag.getScriptLanguage()).toBeUndefined();
        expect(tag.getScriptType()).toBe(TagTypes.defaults.type);
    });

    test("keeps script language and generated accessors in sync", () => {
        const ts = new Tag({
            name: "ts",
            body: "const x: number = 1;",
            meta: {
                type: "ivm",
                language: "ts"
            }
        });

        expect(ts.getScriptType()).toBe("ivm");
        expect(ts.getScriptLanguage()).toBe("ts");
        expect(ts.getCodeBlockLanguage()).toBe("ts");
        expect(ts.isTs).toBe(true);
        expect(ts.getMeta()).toEqual({
            version: "new",
            type: "ivm",
            language: "ts"
        });
        expect(ts.getRaw(true).files[0].name).toBe("ts.ts");

        expect(Tag.getParsedMeta({ isScript: false }, "ivm")).toEqual({
            type: "ivm",
            language: "js"
        });
        expect(Tag.getParsedMeta({ isScript: true, ext: ".mts" }, null)).toEqual({
            type: "ivm",
            language: "ts"
        });

        ts.setScriptType("vm2");
        expect(ts.getScriptType()).toBe("vm2");
        expect(ts.getScriptLanguage()).toBe("ts");
        expect(ts.isScript).toBe(true);
        expect(ts.isVm2).toBe(true);
        ts.unsetVm2();
        expect(ts.getScriptType()).toBe("ivm");
        expect(() => ts.setScriptType("bad")).toThrow("Unknown type");
        expect(ts.getScriptType()).toBe("ivm");
        expect(ts.getScriptLanguage()).toBe("ts");

        ts.setMeta({
            type: "ivm",
            language: "typescript"
        });
        expect(ts.getScriptType()).toBe("ivm");
        expect(ts.getScriptLanguage()).toBe("ts");

        expect(() => ts.setMeta({ type: "ivm", language: "py" })).toThrow("Unsupported script language");
        expect(() => ts.setMeta({ type: "script" })).toThrow("Unknown type");
        expect(() => ts.setMeta({ type: "ts" })).toThrow("Unknown type");
    });

    test("aliases to script tags are stored as text aliases", () => {
        const target = new Tag({ name: "target", body: "return 1", meta: { type: "ivm" } });
        const alias = new Tag({ name: "alias", meta: { type: "ivm" } });

        alias.aliasTo(target);

        expect(alias.isAlias).toBe(true);
        expect(alias.isScript).toBe(false);
        expect(alias.getScriptType()).toBe(TagTypes.defaults.type);
    });

    test("normalizes hop input and prefixes serialized fields", () => {
        const alias = new Tag({ name: "alias", body: "", hops: "alias,target,final" });
        const plain = new Tag({ name: "plain", body: "body" });

        expect(alias.aliasName).toBe("target");
        expect(alias.hops).toEqual(["alias", "target"]);
        expect(alias.getData()).toEqual(expect.objectContaining({ aliasName: "target" }));
        expect(alias.getData()).not.toHaveProperty("hops");

        expect(plain.getData()).toEqual(
            expect.objectContaining({
                aliasName: null,
                args: null,
                name: "plain",
                body: "body"
            })
        );
        expect(plain.getData("", false)).toEqual(expect.objectContaining({ aliasName: "", args: "" }));
        expect(plain.getData("$")).toEqual(
            expect.objectContaining({
                $aliasName: null,
                $args: null,
                $name: "plain",
                $body: "body"
            })
        );
        expect(plain.getData("$", true, ["name", "args"])).toEqual({
            $name: "plain",
            $args: null
        });
    });

    test("reads scalar hop aliases back as aliases", () => {
        const alias = new Tag({ name: "alias", body: "", hops: "target" });
        const bodyTag = new Tag({ name: "plain", body: "body", hops: "target" });
        const self = new Tag({ name: "plain", hops: "plain" });

        expect(alias.aliasName).toBe("target");
        expect(alias.hops).toEqual(["alias", "target"]);
        expect(bodyTag.aliasName).toBe("");
        expect(bodyTag.hops).toEqual(["plain"]);
        expect(self.isAlias).toBe(false);
    });

    test("prefers an explicit alias over a hop target", () => {
        const hops = ["source", "target"];
        expect(new Tag({ name: "source", hops }).aliasName).toBe("target");
        expect(new Tag({ name: "source", hops, aliasName: "explicit" }).aliasName).toBe("explicit");
    });

    test("formats owners, raw output, time info, and equality helpers", async () => {
        runtime.client.findUserById = id =>
            id === "found"
                ? {
                      user: { username: "alice" },
                      nickname: "ally"
                  }
                : null;
        runtime.client.findUsers = () => [
            {
                user: { username: "member" },
                nickname: "mem"
            }
        ];

        const plain = new Tag({
            name: "plain",
            body: "body",
            owner: "found",
            registered: 1,
            lastEdited: 2
        });

        expect(plain.setName("renamed")).toBe(true);
        expect(plain.setOwner("found")).toBe(true);
        expect(plain.setBody("next", { type: TagTypes.defaults.type })).toBe(true);
        expect(plain.getSize()).toBeGreaterThan(0);
        expect(await plain.getOwner()).toBe("alice(ally)");
        expect(await plain.getOwner(false)).toEqual({
            user: { username: "alice" },
            nickname: "ally"
        });
        expect(await new Tag({ name: "x", owner: "0" }).getOwner()).toBe("invalid");
        expect(await new Tag({ name: "x", owner: "missing" }).getOwner()).toBe("not found");
        expect(await new Tag({ name: "x", owner: "found" }).getOwner(true, true, "1")).toBe("member(mem)");

        expect(plain.format().render(false)).toBe("renamed");
        expect(plain.getRaw()).toBe("next");
        expect(plain.getRaw(true)).toMatchObject({ files: expect.any(Array) });
        expect(plain.getTimeInfo(true)).toEqual({
            registeredTimestamp: 1,
            lastEditedTimestamp: 2
        });
        expect(plain.getTimeInfo(false)).toEqual({
            registered: DateUtil.formatDate(1),
            lastEdited: DateUtil.formatDate(2)
        });
        expect(plain.getTimeInfo(false, true)).toEqual({
            registered: "<t:0>",
            lastEdited: "<t:0>"
        });
        expect(await plain.getInfo()).toEqual(
            expect.objectContaining({
                name: "renamed",
                owner: "alice(ally)",
                type: "text",
                language: undefined,
                rawType: 1,
                uses: 0
            })
        );
        expect(await plain.getUsage()).toBe(0);
        expect(plain.formatType()).toBe("text (new)");
        expect(Tag.formatType(plain.type)).toBe("text (new)");
        expect(Tag.formatType(new Tag({ meta: { type: "ivm", language: "ts" } }).type)).toBe("ivm [ts] (new)");

        const same = new Tag({ name: "same", body: "next", owner: "found", meta: { type: "text" } });
        const alias = new Tag({ name: "alias", aliasName: "renamed", args: "a b", meta: { type: "text" } });
        alias._setAliasProps(["alias", "renamed"], ["a", "", "b"]);
        alias._setOriginalProps(plain);

        expect(alias.name).toBe("renamed");
        expect(alias.sameAlias(new Tag({ name: "other", aliasName: "renamed", meta: { type: "text" } }))).toBe(true);
        expect(plain.sameBody(same)).toBe(true);
        expect(plain.sameType(same)).toBe(true);
        expect(plain.equivalent(same)).toBe(true);
        expect(plain.equals(same)).toBe(true);
    });

    test("formats script and alias raw output branches", () => {
        const script = new Tag({ name: "script", body: "console.log(1)", meta: { type: "ivm" } });
        script.setMeta({ type: "ivm", version: "new" });
        expect(script.getVersion()).toBe("new");
        expect(() => script.setVersion("bad")).toThrow("Unknown version");
        expect(script.getRaw()).toContain("Script type is");
        const scriptReply = script.getRaw(true);
        expect(scriptReply.content.render(true)).toContain("Script type is");
        expect(scriptReply.files).toHaveLength(1);

        const alias = new Tag({
            name: "alias",
            aliasName: "target",
            args: "x ".repeat(400),
            meta: { type: "text" }
        });
        expect(alias.getRaw()).toContain("with args");
        expect(alias.getRaw(true)).toMatchObject({ files: expect.any(Array) });

        alias.args = " ".repeat(500) + "value";
        const inline = alias.getRaw(true);
        expect(inline.files).toBeUndefined();
        expect(inline.content.render(true)).toContain("\n```\nvalue\n```");
        expect(alias.getRaw()).toContain("(with args: value)");

        alias.args = "   ";
        expect(alias.getRaw(true).content.render(true)).toBe("**alias** is an alias of **target**.");

        expect(() => alias.aliasTo(null)).toThrow("No target tag provided");
        expect(() => alias.setVersion("")).toThrow("Invalid version");
    });

    test("formats names, alias targets, and hops as literal Discord text", () => {
        const tag = new Tag({ name: "_alias_", aliasName: "_target_", args: "*arg*" });

        expect(tag.formatName().render(false)).toBe("_alias_");
        expect(tag.formatName().render(true)).toBe("\\_alias\\_");
        expect(tag.formatAliasName().render(true)).toBe("\\_target\\_");
        expect(tag.formatHops().map(name => name.render(true))).toEqual(["\\_alias\\_", "\\_target\\_"]);
        expect(tag.format().render(false)).toBe("_alias_ (-> _target_: *arg*)");
        expect(tag.format().render(true)).toBe("\\_alias\\_ (-> \\_target\\_: \\*arg\\*)");
        expect(tag.hops).toEqual(["_alias_", "_target_"]);
    });

    test("supports binary tags and hidden flags", async () => {
        const binBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 0]).subarray(1, 6),
            binaryTag = new Tag({
                name: "bindata",
                body: binBytes,
                meta: { type: "binary" }
            });

        expect(binaryTag.isBinary).toBe(true);
        expect(binaryTag.isHidden).toBe(true);
        expect(binaryTag.isScript).toBe(false);
        expect(binaryTag.getScriptType()).toBe("binary");
        expect(binaryTag.body).toBeInstanceOf(Uint8Array);
        expect(binaryTag.body.buffer).toBe(binBytes.buffer);
        expect(binaryTag.bin.buffer).toBe(binBytes.buffer);
        expect(binaryTag.bin.byteOffset).toBe(binBytes.byteOffset);
        expect(Array.from(binaryTag.body)).toEqual([1, 2, 3, 4, 5]);
        expect(binaryTag.format().render(false)).toBe("bindata (hidden)");
        expect(binaryTag.getSize()).toBe(5 / 1024);

        const raw = binaryTag.getRaw(true);
        expect(raw.files).toHaveLength(1);
        expect(raw.files[0].attachment).toEqual(Buffer.from(binBytes));
        expect(raw.files[0].name).toBe("bindata.bin");

        const dataDb = binaryTag.getData("$");
        expect(dataDb.$body).toBeNull();
        expect(dataDb.$bin).toBeInstanceOf(Buffer);

        const dataJson = binaryTag.getData();
        expect(dataJson.body).toBeInstanceOf(Uint8Array);

        const info = await binaryTag.getInfo();
        expect(info.isBinary).toBe(true);
        expect(info.isHidden).toBe(true);
        expect(info.type).toBe("binary");
        expect(info.body).toContain("[binary data: 5 bytes]");

        const otherBinary = new Tag({
            name: "other",
            body: new Uint8Array([1, 2, 3, 4, 5]),
            meta: { type: "binary" }
        });
        expect(binaryTag.sameBody(otherBinary)).toBe(true);

        const textTag = new Tag({ name: "hello", body: "world" });
        expect(textTag.isHidden).toBe(false);
        expect(textTag.format().render(false)).toBe("hello");

        textTag.setHidden();
        expect(textTag.isHidden).toBe(true);
        expect(textTag.format().render(false)).toBe("hello (hidden)");

        textTag.unsetHidden();
        expect(textTag.isHidden).toBe(false);
        expect(textTag.format().render(false)).toBe("hello");
    });

    test("uses the new byte range when replacing a binary body", () => {
        const tag = new Tag({ body: new Uint8Array([1]), meta: { type: "binary" } });
        const bytes = new Uint8Array([0, 2, 3, 0]).subarray(1, 3);

        tag.setBody(bytes, { type: "binary" });

        expect(tag.bin).toEqual(Buffer.from([2, 3]));
        expect(tag.body.buffer).toBe(bytes.buffer);
        expect(tag.body.byteOffset).toBe(bytes.byteOffset);
    });

    test("clones tags with deep copied data and runtime properties", () => {
        const textTag = new Tag({
            name: "text",
            body: "content",
            owner: "u1",
            args: "arg1",
            meta: { type: "ivm", language: "ts" }
        });
        textTag._hops = ["text", "orig"];
        textTag._usageName = "aliasUsage";
        textTag._fetched = true;

        const clonedText = textTag.clone({ name: "cloned" });
        expect(clonedText).toBeInstanceOf(Tag);
        expect(clonedText.name).toBe("cloned");
        expect(clonedText.body).toBe("content");
        expect(clonedText.owner).toBe("u1");
        expect(clonedText.getScriptLanguage()).toBe("ts");
        expect(clonedText.hops).toEqual(["text", "orig"]);
        expect(clonedText._usageName).toBe("aliasUsage");
        expect(clonedText._fetched).toBe(true);

        const binTag = new Tag({
            name: "bin",
            body: new Uint8Array([1, 2, 3]),
            meta: { type: "binary" },
            owner: "u1"
        });
        const clonedBin = binTag.clone();
        expect(clonedBin.isBinary).toBe(true);
        expect(clonedBin.body).toEqual(new Uint8Array([1, 2, 3]));
        expect(clonedBin.bin).toEqual(Buffer.from([1, 2, 3]));
        expect(clonedBin.bin).toBe(binTag.bin);

        const clonedDeep = binTag.clone({}, { keepBody: false });
        expect(clonedDeep.bin).toEqual(binTag.bin);
        expect(clonedDeep.bin).not.toBe(binTag.bin);
    });
});
