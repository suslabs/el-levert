import { User } from "discord.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandReply
} from "../../helpers/commandHarness.js";

let runtime, client, users, ctx, util;

const id = "100000000000000021";

function account(id, username, globalName) {
    return new User(client.client, {
        id,
        username,
        global_name: globalName,
        discriminator: "0",
        avatar: null,
        bot: false
    });
}

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    client = runtime.client;
    users = client.client.users.cache;
    users.clear();
    const author = account(id, "ada.n", "Ada North");
    users.set(id, author);
    ctx = { author: author._clone(), guildId: null };
    util = (await import("../../../src/util/commands/UserCommandUtil.js")).default;
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

test("resolves self by account ID, keeps strict filters offline and rejects malformed targets", async () => {
    const lookup = vi.spyOn(client, "fetchUser");
    for (const text of ["ME", "self", id, ` <@${id}> `, `<@!${id}>`]) {
        expect(util.readId(ctx, text)).toBe(id);
        expect((await util.resolve(ctx, text)).target.isSelf).toBe(true);
    }
    expect(lookup).not.toHaveBeenCalled();
    expect((await util.resolve(ctx, "ada.n")).target.isSelf).toBe(true);
    expect((await util.resolve(ctx, undefined, { defaultSelf: true })).target.id).toBe(id);
    expect((await util.resolve(ctx, "self", { onlyMembers: true, fallback: true })).error).toBeDefined();
    for (const text of ["", " ", `<@&${id}>`, `<#${id}>`, `<@${id}`]) {
        expect(util.readId(ctx, text)).toBeNull();
        expect((await util.resolve(ctx, text, { defaultSelf: true, fallback: true })).error).toBeDefined();
    }
    expect((await util.resolve(ctx, " ghost ", { fallback: true })).target).toMatchObject({
        id: "ghost",
        missing: true
    });
    expect((await util.resolve(ctx, " ghost ")).error.render(false)).toContain("User ghost not found.");
    expect((await util.resolveKey(ctx, undefined)).error).toBeDefined();
    expect(await util.resolveActor({ arg: () => " UNKNOWN " })).toEqual({ actor: "unknown" });

    const heart = account("100000000000000025", "heart", "<3");
    users.set(heart.id, heart);
    expect((await util.resolve(ctx, "<3")).target.id).toBe(heart.id);

    const guild = { id: "g1", members: { cache: new Map() } };
    const selfMember = { id, user: users.get(id), guild, nickname: "Captain" };
    guild.members.cache.set(id, selfMember);
    const guildCtx = { author: ctx.author, guildId: "g1", guild, member: selfMember };
    expect((await util.resolve(guildCtx, "me")).target).toMatchObject({
        id,
        isSelf: true,
        nickname: "Captain"
    });
});

test("displays the same observed identity across pages, audit actors and restart", async () => {
    await addAdmin(runtime, id);
    const msg = createCommandMessage("", { author: ctx.author });
    const run = (name, args) =>
        renderCommandReply(runtime, getCommand(runtime, name), args, { msg, handler: client.commandHandler });
    const manager = client.userManager;
    const guild = { id: msg.guildId, members: { cache: new Map() } };
    const user = users.get(id);
    guild.members.cache.set(id, { user, guild, id, nickname: "Sparrow" });
    client.client.guilds.cache.set(guild.id, guild);
    manager.observe(user);
    await run("tag", "add example first");
    await run("tag", "edit example second");
    const lookup = vi.spyOn(manager, "getUsers");
    expect((await run("tag", "lb count")).embeds[0].description).toContain("ada.n");
    expect((await run("perm", "list --all")).embeds[0].description).toContain("ada.n");
    expect((await run("tag", "audit --actor self --all")).embeds[0].description.match(/ada\.n/g)).toHaveLength(2);
    expect(lookup.mock.calls.at(-1)[0]).toEqual(new Set([id]));
    expect((await run("perm", "audit --user me")).content).toBeDefined();
    expect((await run("tag", 'list "Ada North"')).content).toContain("You have");
    expect((await run("tag", "count Sparrow")).content).toContain("You have");
    expect((await run("tag", `lb uses ${id}`)).content).toContain("You have");
    expect((await run("perm", `check <@!${id}>`)).content).toContain("You have");
    client.client.guilds.cache.clear();
    users.clear();
    await manager.unload();
    await manager.load();
    expect((await manager.search("Sparrow")).matches).toEqual([]);
    expect((await manager.search("ada.n", { onlyMembers: true })).matches).toEqual([]);
    expect((await util.resolve(ctx, "ada.n")).target.id).toBe(id);
    expect((await util.resolve(ctx, "ada.n", { live: true })).error).toBeDefined();

    let release;
    client.fetchUser = vi.fn(
        () =>
            new Promise(resolve => {
                release = resolve;
            })
    );
    const search = manager.search("ada.n");
    await vi.waitFor(() => expect(release).toBeDefined());
    manager.observe(account(id, "new.name", null));
    await manager.flush();
    release(user);
    expect((await search).matches).toEqual([]);
    await manager.unload();
    await manager.load();
    expect(await manager.user_db.findByName("new.name")).toMatchObject([{ id, globalName: null }]);
    client.fetchUser.mockRejectedValue(Object.assign(new TypeError("timeout"), { code: "ETIMEDOUT" }));
    expect((await util.resolve(ctx, "new.name", { live: true, fallback: true })).error.render(false)).toContain(
        "incomplete"
    );
});

test("never drops malformed or misplaced actor filters from audit requests", async () => {
    await addAdmin(runtime, id);
    for (const name of ["tag", "perm"]) {
        const command = getCommand(runtime, name);
        const msg = createCommandMessage("", { author: ctx.author });
        const manager = name === "tag" ? client.tagManager : client.permManager;
        const list = vi.spyOn(manager, "audit");
        const detail = vi.spyOn(manager, "auditDetail");
        for (const args of [
            'audit --actor ""',
            "audit --user <@&123>",
            "audit sample 1 --actor self",
            "audit sample 1 --from yesterday",
            "audit sample 1 --op create"
        ]) {
            await renderCommandReply(runtime, command, args, { msg, handler: client.commandHandler });
        }
        expect(list).not.toHaveBeenCalled();
        expect(detail).not.toHaveBeenCalled();
    }
});

test("a quoted exact name can receive a tag only once ambiguity is resolved", async () => {
    const msg = createCommandMessage("", { author: ctx.author });
    const run = args => renderCommandReply(runtime, getCommand(runtime, "tag"), args, { msg });
    const other = account("100000000000000022", "north", "Ada North");
    users.set(other.id, other);
    await run("add example hello");
    expect((await run('transfer example "Ada North"')).content).toContain("Could not identify");
    expect((await run("chown example nort")).content).toContain("not found");
    expect((await client.tagManager.fetch("example")).owner).toBe(id);
    expect((await run(`chown example <@${other.id}>`)).content).toContain("Transferred");
    expect((await client.tagManager.fetch("example")).owner).toBe(other.id);
});
