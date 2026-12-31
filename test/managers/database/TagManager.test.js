import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import createHttpStubServer from "../../helpers/httpStubServer.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

import ArrayUtil from "../../../src/util/ArrayUtil.js";

let runtime;
let Tag;
let TagError;
let TagManager;
let managers = [];
let servers = [];

async function createManager(enabled = true) {
    const manager = new TagManager(enabled);
    managers.push(manager);

    if (enabled) {
        await manager.load();
    }

    return manager;
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadUsers: true,
        loadVMs: false
    });

    TagManager = (await import("../../../src/managers/database/TagManager.js")).default;
    TagError = (await import("../../../src/errors/TagError.js")).default;
    Tag = (await import("../../../src/structures/tag/Tag.js")).default;

    managers = [];
    servers = [];

    const TagVM = (await import("../../../src/vm/isolated-vm/TagVM.js")).default,
        TagVM2 = (await import("../../../src/vm/vm2/TagVM2.js")).default;

    vi.spyOn(TagVM2.prototype, "load").mockImplementation(() => {});
    await runtime.client.loadComponents(
        "VMs",
        { tagVM: TagVM, tagVM2: TagVM2 },
        { tagVM: [true], tagVM2: [true] },
        { showLogMessages: false, showLoadingMessages: false }
    );

    vi.spyOn(runtime.client.tagVM, "runScript").mockImplementation(
        (body, values, options) => `tagVM:${body}:${values.args}:${values.tag.name}:${options?.language ?? "none"}`
    );
    vi.spyOn(runtime.client.tagVM2, "runScript").mockImplementation(
        (body, values, options) => `tagVM2:${body}:${values.args}:${values.tag.name}:${options?.language ?? "none"}`
    );
    runtime.client.fetchUser = id => {
        if (id === "u9") {
            return Promise.reject(new TypeError("missing"));
        }

        return Promise.resolve({ id, username: `name-${id}`, bot: false, globalName: null });
    };
}, 20000);

afterEach(async () => {
    for (const manager of managers) {
        await manager.unload();
    }

    for (const server of servers) {
        await server.close();
    }

    await cleanupRuntime(runtime);
});

describe("TagManager", () => {
    test("loads a real sqlite database and covers the main tag lifecycle", async () => {
        const manager = await createManager();

        const plain = await manager.add("plain", "alpha beta", "u1", { type: "text" });
        await manager.add("legacy", "old body", "u1", { type: "text", version: "old" });
        const ivmTag = await manager.add("script_ivm", "return args", "u2", { type: "ivm" });
        const vm2Tag = await manager.add("script_vm2", "return args", "u2", { type: "vm2" });
        await manager.add("roll1", "dice one", "u3", { type: "text" });
        await manager.add("roll2", "dice two", "u3", { type: "text" });

        const [alias, created] = await manager.alias(null, plain, "extra", {
            name: "plain_alias",
            owner: "u1"
        });

        expect(created).toBe(true);
        expect(alias.isAlias).toBe(true);
        expect(await manager.execute(await manager.fetch("plain_alias"), "ignored")).toBe("alpha beta");
        expect(await manager.execute(ivmTag, undefined, { extra: 0 })).toBe(
            "tagVM:return args:undefined:script_ivm:js"
        );
        expect(await manager.execute(ivmTag, "run", { extra: 1 })).toBe("tagVM:return args:run:script_ivm:js");
        expect(await manager.execute(vm2Tag, "again", { extra: 2 })).toBe("tagVM2:return args:again:script_vm2:none");

        const tsTag = await manager.add("script_ts", "const value: number = 1; return value;", "u2", {
            type: "ivm",
            language: "ts"
        });
        expect(await manager.execute(tsTag, "again", { extra: 3 })).toBe(
            "tagVM:const value: number = 1; return value;:again:script_ts:ts"
        );

        await manager.edit(await manager.fetch("plain"), "alpha gamma", { type: "text" }, true);
        await manager.updateProps(
            "plain",
            {
                name: "plain_renamed",
                body: "moved body",
                owner: "u9",
                meta: { type: "text" }
            },
            true
        );

        expect(await manager.count()).toBe(8);
        expect(await manager.count("u1")).toBe(2);
        expect((await manager.tag_db.quotaFetch("u1")).count).toBe(2);
        expect((await manager.tag_db.quotaFetch("u9")).count).toBe(1);
        expect(await manager.tag_db.usageFetch("plain_alias")).toBe(1);
        expect(await manager.tag_db.usageFetch("script_ivm")).toBe(2);
        expect(await manager.tag_db.usageFetch("script_vm2")).toBe(1);
        expect(await manager.tag_db.usageFetch("plain")).toBeNull();
        expect(await manager.tag_db.usageFetch("plain_renamed")).toBe(0);
        expect(await manager.search("plain", { minDist: 0 }, { limit: 5 })).toMatchObject({
            results: expect.arrayContaining(["plain_alias", "plain_renamed"])
        });
        expect(await manager.fullSearch("moved", { maxResults: 10 })).toMatchObject({
            other: {
                hasInfo: true
            }
        });

        const lookup = vi.spyOn(runtime.client.userManager, "getUsers");
        const { items: sizeLeaderboard } = await manager.leaderboard("size", { limit: 10 });
        expect(sizeLeaderboard).toContainEqual(expect.objectContaining({ user: "u9", username: "NOT FOUND" }));
        expect(lookup).toHaveBeenCalledOnce();

        await manager.execute(await manager.fetch("roll1"), "");
        await manager.delete(await manager.fetch("roll1"));
        expect(await manager.count("u3")).toBe(1);
        expect(await manager.tag_db.usageFetch("roll1")).toBe(1);

        const { items: usageLeaderboard } = await manager.leaderboard("usage", { limit: 10 });
        expect(lookup).toHaveBeenCalledOnce();
        expect(usageLeaderboard).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ name: "plain_alias", count: 1, exists: true }),
                expect.objectContaining({ name: "roll1", count: 1, exists: false })
            ])
        );
    });

    test("checks tag existence for single and multiple names", async () => {
        const manager = await createManager();

        await manager.add("alpha", "body", "u1", { type: "text" });
        await manager.add("beta", "body", "u1", { type: "text" });

        expect(await manager.exists("alpha")).toBe(true);
        expect(await manager.exists("missing")).toBe(false);
        expect(await manager.exists(["alpha", "missing", "beta"])).toEqual([true, false, true]);
        await expect(manager.exists(["alpha", "bad name"], true)).rejects.toThrow("must consist");
    });

    test("accounts concurrent edits from the current stored row and records each actual before-image", async () => {
        const manager = await createManager();
        const stale = await manager.add("editable", "a", "u1", { type: "text" });
        const [first, second] = await Promise.all([
            manager.edit(stale, "123456789ab", { type: "text" }, true),
            manager.edit(stale, "12345", { type: "text" }, true)
        ]);

        const saved = await manager.fetch(stale.name);
        expect(saved.body).toBe(second.body);
        expect(await manager.getQuota("u1")).toMatchObject({ count: 1, quota: saved.getSize() });
        expect(stale.body).toBe("a");

        const subject = await manager.revisions.findSubject(stale.name);
        const latest = await manager.revisions.fetchLatest(subject);
        const previous = await manager.revisions.fetchPrevious(latest);
        expect(latest.snapshot.body).toBe(second.body);
        expect(previous.snapshot.body).toBe(first.body);
        expect(latest.changed).toEqual(["body"]);
    });

    test("preserves the current owner and body across partial mutations and rolls back alias renames", async () => {
        const manager = await createManager();
        const stale = await manager.add("editable", "old", "u1", { type: "text" });
        const [alias] = await manager.alias(null, stale, "", { name: "shortcut", owner: "u1" });
        await manager.chown(stale, "u2", true);

        await manager.edit(stale, "current contents", { type: "text" }, true);
        const updated = await manager.updateProps(stale.name, { meta: { version: "old" } });

        expect(updated.owner).toBe("u2");
        expect(updated.body).toBe("current contents");
        expect(updated.getVersion()).toBe("old");
        expect(await manager.getQuota("u2")).toMatchObject({ count: 1, quota: updated.getSize() });
        expect(await manager.getQuota("u1")).toMatchObject({ count: 1, quota: alias.getSize() });

        const warmed = (await manager.search("editable")).results;
        const fail = vi.spyOn(manager.revisions, "recordUpdate").mockRejectedValueOnce(new TagError("Revision failed"));
        await expect(manager.rename(stale, "renamed", true)).rejects.toThrow("Revision failed");
        fail.mockRestore();

        expect((await manager.search("editable")).results).toEqual(warmed);
        expect(await manager.fetch("renamed")).toBeNull();
        expect((await manager.fetch(alias.name)).aliasName).toBe(stale.name);

        await manager.rename(stale, "renamed", true);
        expect((await manager.fetch(alias.name)).aliasName).toBe("renamed");
        const subject = await manager.revisions.findSubject(alias.name);
        const latest = await manager.revisions.fetchLatest(subject);
        expect(latest.snapshot.aliasName).toBe("renamed");
        expect(latest.changed).toEqual(["aliasName"]);
        expect((await manager.search("editable")).results).not.toContain(stale.name);
    });

    test("retains historical usage when a tag is renamed to a previously used name", async () => {
        const manager = await createManager();
        const previous = await manager.add("target", "old", "u1", { type: "text" });
        const next = await manager.add("source", "body", "u1", { type: "text" });

        await manager.execute(previous, "");
        await manager.delete(previous);
        await manager.execute(next, "");
        await manager.rename(next, previous.name, true);

        expect(await manager.tag_db.usageFetch(next.name)).toBeNull();
        expect(await manager.tag_db.usageFetch(previous.name)).toBe(2);
    });

    test("treats uncertain public string inputs as absent instead of using generic length semantics", async () => {
        const manager = await createManager();

        await manager.add("alpha", "body", "u1", { type: "text" });
        await manager.add("beta", "body", "u2", { type: "text" });
        await manager.add("script", "return args", "u1", { type: "ivm" });

        expect(await manager.count({ length: 1 })).toBe(3);
        expect(await manager.random({ length: 1 })).toMatch(/^(alpha|beta|script)$/);
        expect(await manager.execute(await manager.fetch("script"), ["bad"])).toBe(
            "tagVM:return args:undefined:script:js"
        );
    });

    test("routes alias usage down the chain until it hits bound args or the final target", async () => {
        const manager = await createManager();

        const target = await manager.add("target", "body", "u1", { type: "text" });
        const [direct] = await manager.alias(null, target, "", {
            name: "direct",
            owner: "u1"
        });
        const [bound] = await manager.alias(null, target, "fixed", {
            name: "bound",
            owner: "u1"
        });
        const [passthrough] = await manager.alias(null, bound, "", {
            name: "passthrough",
            owner: "u1"
        });

        await manager.execute(direct, "runtime");
        await manager.execute(bound, "runtime");
        await manager.execute(passthrough, "runtime");

        expect(await manager.tag_db.usageFetch("target")).toBe(1);
        expect(await manager.tag_db.usageFetch("direct")).toBe(0);
        expect(await manager.tag_db.usageFetch("bound")).toBe(2);
        expect(await manager.tag_db.usageFetch("passthrough")).toBe(0);

        const defaultResolved = await manager.fetchAlias(passthrough),
            targetResolved = await manager.fetchAlias(passthrough, false);

        expect(defaultResolved.name).toBe("passthrough");
        expect(targetResolved.name).toBe("target");
    });

    test("covers validation and stale-row error paths against the real database", async () => {
        const manager = await createManager();

        expect(manager.checkName(123, false)).toEqual(["123", null]);
        expect(manager.checkName("bad name", false)).toEqual([null, expect.stringContaining("must consist")]);
        expect(manager.checkBody(123, false)).toEqual(["123", null]);
        expect(manager.checkBody("", false)).toEqual([null, "Tag body is empty"]);
        expect(() => Tag.normalizeMeta("text")).toThrow("Invalid tag meta");
        expect(() => Tag.normalizeMeta(null)).toThrow("Invalid tag meta");
        await expect(manager.fetch("missing", true)).rejects.toThrow("Tag doesn't exist");
        expect(() => new Tag({ name: "bad", body: "body", owner: "u", meta: { type: "weird" } })).toThrow(
            "Unknown type: weird"
        );

        const tag = await manager.add("same", "body", "u1", { type: "text" });
        await expect(manager.add("legacy_call", "body", "u1", "text")).rejects.toThrow("Invalid tag meta");
        await expect(manager.add("same", "body", "u1", { type: "text" })).rejects.toThrow("Tag already exists");
        await expect(manager.edit(tag, "body", "text", true)).rejects.toThrow("Invalid tag meta");
        await expect(manager.edit(tag, "body", { type: "text" }, true)).rejects.toThrow("same body");

        await manager.tag_db.quotaCreate("u5");
        await manager.tag_db.add(new Tag({ name: "orphan", owner: "u5", aliasName: "missing" }));
        await expect(manager.fetchAlias(await manager.fetch("orphan"))).rejects.toThrow("Hop not found");

        const stale = new Tag({ name: "stale", body: "old", owner: "u5" });
        await expect(manager.delete(stale, true)).rejects.toThrow("Tag doesn't exist");
        await expect(manager.leaderboard("invalid")).rejects.toThrow("Invalid leaderboard type");
        await expect(manager.leaderboard("count", 0)).rejects.toThrow("Invalid leaderboard limit");
    });

    test("handles attachment download paths and size errors through the real HTTP helper", async () => {
        const manager = await createManager();
        const plainServer = await createHttpStubServer({
            "/plain.txt": () => ({
                headers: {
                    "content-type": "text/plain"
                },
                body: "plain file"
            }),
            "/script.js": () => ({
                headers: {
                    "content-type": "application/javascript"
                },
                body: "console.log(1);"
            })
        });
        servers.push(plainServer);

        await expect(
            manager.downloadBody(
                "args",
                {
                    attachments: [{ url: `${plainServer.url}/plain.txt`, contentType: "text/plain", size: 1 }]
                },
                "tag"
            )
        ).resolves.toEqual({
            body: "plain file",
            language: "",
            isScript: false,
            isBinary: false,
            isFile: true
        });

        await expect(
            manager.downloadBody(
                "args",
                {
                    attachments: [
                        { url: `${plainServer.url}/script.js`, contentType: "application/javascript", size: 1 }
                    ]
                },
                "eval"
            )
        ).resolves.toEqual({
            body: "console.log(1);",
            language: "js",
            isScript: true,
            isBinary: false,
            isFile: true
        });

        await expect(
            manager.downloadBody("prefix", { attachments: [{ url: `${plainServer.url}/plain.txt` }] }, "tag")
        ).rejects.toThrow("Attachment doesn't have a content type");

        await expect(
            manager.downloadBody(
                "",
                {
                    attachments: [{ url: `${plainServer.url}/plain.txt`, contentType: "text/plain", size: 9999999 }]
                },
                "tag"
            )
        ).rejects.toThrow("Tags can take up at most");

        await expect(manager.downloadBody("", { attachments: [] }, "invalid")).rejects.toThrow("Invalid body type");
        expect(TagError).toBeDefined();
    });

    test("refreshes linked files and applies their actual content types and size limits", async () => {
        const manager = await createManager();
        manager.maxTagSize = { text: 2, script: 1, binary: 3 };

        const server = await createHttpStubServer({
            "/plain.txt": () => ({ headers: { "content-type": "text/plain" }, body: "plain text" }),
            "/code.js": () => ({ headers: { "content-type": "application/javascript" }, body: "x".repeat(1500) }),
            "/script.ts": () => ({
                headers: { "content-type": "application/typescript" },
                body: "const n: number = 1;"
            }),
            "/fallback.ts": () => ({ headers: { "content-type": "text/plain" }, body: "const m: number = 2;" }),
            "/octet.ts": () => ({
                headers: { "content-type": "application/octet-stream" },
                body: "const k: number = 3;"
            }),
            "/data.json": () => ({ headers: { "content-type": "application/json" }, body: '{"value":1}' }),
            "/file.bin": () => ({
                headers: { "content-type": "application/octet-stream" },
                body: Buffer.from([0, 1, 2])
            }),
            "/wrong.txt": () => ({ headers: { "content-type": "image/png" }, body: "image" })
        });
        servers.push(server);

        const post = vi.spyOn(runtime.client.client.rest, "post").mockImplementation(async (route, options) => ({
            refreshed_urls: options.body.attachment_urls.map(url => ({
                original: url,
                refreshed: `${server.url}/${new URL(url).pathname.split("/").at(-1)}`
            }))
        }));

        try {
            const base = "https://cdn.discordapp.com/attachments/1/2/";

            expect(await manager.downloadBody(`${base}image.png`, { attachments: new Map() }, "tag")).toBeNull();
            expect(await manager.downloadBody(`words ${base}plain.txt`, { attachments: new Map() }, "tag")).toBeNull();

            await expect(manager.downloadBody(`${base}plain.txt`, { attachments: new Map() }, "tag")).resolves.toEqual({
                body: "plain text",
                language: "",
                isFile: true,
                isBinary: false,
                isScript: false
            });
            await expect(manager.downloadBody(`${base}script.ts`, { attachments: new Map() }, "tag")).resolves.toEqual({
                body: "const n: number = 1;",
                language: "ts",
                isFile: true,
                isBinary: false,
                isScript: true
            });
            await expect(
                manager.downloadBody(`${base}fallback.ts`, { attachments: new Map() }, "tag")
            ).resolves.toEqual({
                body: "const m: number = 2;",
                language: "ts",
                isFile: true,
                isBinary: false,
                isScript: true
            });
            await expect(manager.downloadBody(`${base}octet.ts`, { attachments: new Map() }, "tag")).resolves.toEqual({
                body: "const k: number = 3;",
                language: "ts",
                isFile: true,
                isBinary: false,
                isScript: true
            });
            await expect(manager.downloadBody(`${base}code.js`, { attachments: new Map() }, "tag")).rejects.toThrow(
                "Scripts can take up at most 1 kb"
            );

            const json = await manager.downloadBody(`${base}data.json`, { attachments: new Map() }, "tag");
            expect(json.body).toBe('{"value":1}');

            const binary = await manager.downloadBody(`${base}file.bin`, { attachments: new Map() }, "tag");
            expect(binary.isBinary).toBe(true);
            expect(Array.from(binary.body)).toEqual([0, 1, 2]);

            const binaryEval = await manager.downloadBody(`${base}file.bin`, { attachments: new Map() }, "eval");
            expect(binaryEval.isBinary).toBe(true);
            expect(Array.from(binaryEval.body)).toEqual([0, 1, 2]);

            const wrong = await manager.downloadBody(`${base}wrong.txt`, { attachments: new Map() }, "tag");
            expect(wrong.isFile).toBe(false);
            expect(wrong.body.trim()).toBe(`${base}wrong.txt`);
            expect(server.state.requests.every(request => request.method === "GET")).toBe(true);

            post.mockResolvedValueOnce({ refreshed_urls: [] });
            await expect(manager.downloadBody(`${base}plain.txt`, { attachments: new Map() }, "tag")).rejects.toThrow(
                "Discord did not refresh attachment URL"
            );
        } finally {
            post.mockRestore();
        }
    });

    test("emulates tags with tag fields, defaults, and normal execution flow", async () => {
        const manager = await createManager();

        await manager.add("target", "return args", "u1", { type: "ivm" });

        const emulated = manager.emulateTag({
            body: "return args",
            type: "ivm",
            owner: "u2",
            name: "faux",
            args: "bound",
            language: "js"
        });

        expect(emulated.name).toBe("faux");
        expect(emulated.body).toBe("return args");
        expect(emulated.owner).toBe("u2");
        expect(emulated.args).toBe("bound");
        expect(emulated.getScriptType()).toBe("ivm");
        expect(emulated.getScriptLanguage()).toBe("js");

        expect(await manager.execute(emulated, "runtime")).toBe("tagVM:return args:runtime bound:faux:js");

        const alias = manager.emulateTag({
            alias: "target",
            owner: "u3"
        });

        expect(alias.name).toBe("dummy-tag");
        expect(alias.aliasName).toBe("target");
        expect(await manager.execute(alias, "runtime")).toBe("tagVM:return args:runtime:dummy-tag:js");

        expect(manager.emulateTag({ body: "return args", type: "ivm" }).owner).toBe("owner-id");

        runtime.client.owner = "";
        expect(() => manager.emulateTag({ body: "return 1" })).toThrow("Tag owner is required for emulation");
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let TagManager;
    let managers;

    async function createManager() {
        const manager = new TagManager(true);
        managers.push(manager);

        await manager.load();
        return manager;
    }

    beforeEach(async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false
        });

        TagManager = (await import("../../../src/managers/database/TagManager.js")).default;
        managers = [];
    });

    afterEach(async () => {
        for (const manager of managers) {
            await manager.unload();
        }

        await cleanupRuntime(runtime);
        runtime = null;
    });

    describe("TagManager branch coverage", () => {
        test("covers alias validation, recursion, and random lookup branches", async () => {
            const manager = await createManager();
            const alpha = await manager.add("alpha", "alpha body", "u1", { type: "text" });
            const beta = await manager.add("beta", "beta body", "u2", { type: "text" });

            await expect(manager.alias(null, null)).rejects.toThrow("Alias target doesn't exist");
            await expect(manager.alias(null, alpha, "", null)).rejects.toThrow("No info for creating the tag provided");
            await expect(manager.rename(alpha, "alpha", true)).rejects.toThrow("same name");
            await expect(manager.rename(beta, "alpha", true)).rejects.toThrow("Tag already exists");
            await expect(manager.random("bad name", true)).rejects.toThrow("must consist of Latin characters");

            await manager.add("dice1", "one", "u3", { type: "text" });
            await manager.add("dice2", "two", "u3", { type: "text" });

            expect(await manager.random("dice", true)).toMatch(/^dice[12]$/);
            expect(await manager.random("")).not.toBeNull();

            const [alphaAlias] = await manager.alias(alpha, beta, "x");
            await expect(manager.alias(alphaAlias, beta, "x")).rejects.toThrow("same target and args");

            const [loopA] = await manager.alias(await manager.fetch("alpha"), await manager.fetch("beta"), "");
            const [loopB] = await manager.alias(await manager.fetch("beta"), loopA, "");

            await expect(manager.fetchAlias(loopB)).rejects.toThrow("Tag recursion detected");
        });

        test("falls back to attachment urls when file validation rejects the upload", async () => {
            const manager = await createManager();
            const out = await manager.downloadBody(
                "prefix",
                {
                    attachments: [
                        {
                            url: "https://example.com/file.png",
                            contentType: "image/png"
                        }
                    ]
                },
                "tag"
            );

            expect(out).toEqual({
                body: "prefix https://example.com/file.png",
                isScript: false,
                isBinary: false,
                isFile: false
            });
        });

        test("lists and partitions tags into new and old with split", async () => {
            const manager = await createManager();
            await manager.add("tag-new", "body 1", "u1", { type: "text" });

            const res = await manager.list("u1");
            expect(res.totalCount).toBe(1);
            expect(res.items.map(tag => tag.name)).toEqual(["tag-new"]);
        });

        test("supports binary tags, hide/unhide operations, and quota limits", async () => {
            const manager = await createManager();
            const binData = new Uint8Array([10, 20, 30, 40]);

            const binTag = await manager.add("mybin", binData, "u1", { type: "binary" });
            expect(binTag.isBinary).toBe(true);
            expect(binTag.isHidden).toBe(true);

            await expect(manager.execute(binTag)).rejects.toThrow("Tag is a binary tag");

            const fetchedBin = await manager.fetch("mybin");
            expect(fetchedBin.isBinary).toBe(true);
            expect(fetchedBin.body).toBeInstanceOf(Uint8Array);
            expect(Array.from(fetchedBin.body)).toEqual([10, 20, 30, 40]);

            const fullSearch = await manager.fullSearch("30");
            expect(fullSearch.results.find(t => t.name === "mybin")).toBeUndefined();

            const searchRes = await manager.search("mybin");
            expect(searchRes.results).not.toContain("mybin");

            await expect(manager.unhide(binTag)).rejects.toThrow("Binary tags cannot be unhidden");

            const textTag = await manager.add("mytext", "searchable content", "u1", { type: "text" });
            expect(textTag.isHidden).toBe(false);

            let textSearch = await manager.search("mytext");
            expect(textSearch.results).toContain("mytext");

            await manager.hide(textTag);
            expect((await manager.fetch("mytext")).isHidden).toBe(true);

            expect(await manager.dump()).not.toContain("mytext");
            expect(await manager.dump()).not.toContain("mybin");

            const allDump = await manager.dump(null);
            expect(allDump).toContain("mytext (hidden)");
            expect(allDump).toContain("mybin (hidden)");

            const fullDump = await ArrayUtil.fromAsync(manager.fullDump(), tag => tag.name);
            expect(fullDump).toContain("mytext");
            expect(fullDump).toContain("mybin");

            const defaultList = await manager.list("u1");
            expect(defaultList.items.map(t => t.name)).not.toContain("mytext");
            expect(defaultList.items.map(t => t.name)).not.toContain("mybin");

            const allList = await manager.list({ user: "u1", all: true });
            expect(allList.items.map(t => t.name)).toContain("mytext");
            expect(allList.items.map(t => t.name)).toContain("mybin");

            textSearch = await manager.search("mytext");
            expect(textSearch.results).not.toContain("mytext");

            await manager.unhide(textTag);
            expect((await manager.fetch("mytext")).isHidden).toBe(false);

            textSearch = await manager.search("mytext");
            expect(textSearch.results).toContain("mytext");

            manager.maxTagCount = 2;
            await expect(manager.add("overflow", "third tag", "u1", { type: "text" })).rejects.toThrow(
                "Maximum tag count quota of 2 has been exceeded"
            );

            manager.maxTagCount = -1;
            const unlimitedCountTag = await manager.add("overflow", "third tag", "u1", { type: "text" });
            expect(unlimitedCountTag.name).toBe("overflow");

            manager.maxTagSize = { text: 0.001, script: 100, binary: 100 };
            await expect(manager.add("too_big", "x".repeat(500), "u1", { type: "text" })).rejects.toThrow(
                "Tags can take up at most 0.001 kb"
            );

            manager.maxTagSize = { text: -1, script: 100, binary: 100 };
            const unlimitedSizeTag = await manager.add("too_big", "x".repeat(500), "u1", { type: "text" });
            expect(unlimitedSizeTag.name).toBe("too_big");
            expect(manager._checkTagSize(unlimitedSizeTag)).toBe(unlimitedSizeTag.getSize());

            manager.maxQuota = 0.0001;
            await expect(manager.add("quota_overflow", "x".repeat(500), "u1", { type: "text" })).rejects.toThrow(
                "Maximum quota of 0.0001 kb has been exceeded"
            );

            manager.maxQuota = -1;
            const unlimitedQuotaTag = await manager.add("quota_overflow", "x".repeat(500), "u1", { type: "text" });
            expect(unlimitedQuotaTag.name).toBe("quota_overflow");
        });
    });
});
