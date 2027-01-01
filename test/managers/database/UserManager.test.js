import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";

let runtime, manager, client;

function user(id, username, globalName = null) {
    return createDiscordUser({ id, username, globalName });
}

function guild(id) {
    const group = { id, members: { cache: new Map() } };
    client.client.guilds.cache.set(id, group);
    return group;
}

function member(group, account, nickname) {
    const value = { id: account.id, user: account, guild: group, nickname };
    group.members.cache.set(account.id, value);
    return value;
}

beforeEach(async () => {
    runtime = await createRuntime({
        config: { features: { permissions: false, reminders: false, ai: false } }
    });
    client = runtime.client;
    manager = client.userManager;
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

test("deduplicates bursts and retains pending changes across commits and retries", async () => {
    const account = user("123", "first");
    for (let i = 0; i < 10; i++) {
        manager.observe(account);
    }
    manager.observe({ ...account, partial: true, username: "ignored" });
    expect((await manager.getUsers(["123"])).get("123").username).toBe("first");

    const writes = vi.spyOn(manager.user_db, "upsertMany");
    const writing = manager.flush();
    expect(manager.flush()).toBe(writing);
    account.username = "second";
    manager.observe(account);
    await writing;
    expect(writes.mock.calls[0][0]).toHaveLength(1);
    expect(writes.mock.calls[0][0][0]).toMatchObject({ username: "first", user: null });
    writes.mockRejectedValueOnce(new TypeError("busy"));
    await expect(manager.flush()).rejects.toThrow("busy");
    await manager.flush();
    expect(await manager.user_db.fetchMany(["123"])).toMatchObject([{ username: "second" }]);
});

test("ranks hidden usernames, nicknames per guild and global names before slicing", async () => {
    const a = guild("a"),
        b = guild("b");
    const target = user("2", "alice", "✨");
    member(a, target, "masked");
    const remote = member(b, target, "remote");
    member(a, user("1", "other", "Alice"), "alicia");
    member(b, user("3", "third"), "Alice");

    const result = await manager.search(" ALICE ", { guildId: "a", onlyMembers: true, limit: 1 });
    expect(result.exactCount).toBe(3);
    expect(result.matches.map(record => record.id)).toEqual(["2"]);
    expect(result.matches[0].nickname).toBe("masked");
    expect((await manager.search("remote")).matches[0].member).toBe(remote);
    expect((await manager.search("✨")).matches[0].username).toBe("alice");
    await expect(manager.search("  ")).rejects.toThrow("No query");
    await expect(manager.search("alice", { limit: Infinity })).rejects.toThrow("limit");
    expect((await manager.search("alice", { searchMembers: false })).matches).toEqual([]);
});

test("prefers a fetched local membership and never widens member-only requests", async () => {
    await expect(manager.getUser("1", { window: 0 })).rejects.toThrow("window");
    const a = guild("a"),
        b = guild("b");
    const account = user("100000000000000001", "alpha");
    member(b, account, "remote");
    client.fetchMember = vi.fn(async group => member(group, account, "local"));
    client.fetchUser = vi.fn(async () => account);
    const result = await manager.search(`<@!${account.id}>`, { guildId: a.id, onlyMembers: true });
    expect(result.matches[0].nickname).toBe("local");
    expect(client.fetchMember).toHaveBeenCalledWith(a, account.id);
    client.client.guilds.cache.clear();
    manager.observe(account);
    expect(await manager.getUser(account.id, { onlyMembers: true })).toBeNull();
    expect((await manager.search("alpha", { onlyMembers: true })).matches).toEqual([]);
    expect(client.fetchUser).not.toHaveBeenCalled();
});

test("verifies stale cache hits after reopen, refills, and keeps historical data separate from live results", async () => {
    const stale = user("1", "hello"),
        current = user("2", "hello_world");
    manager.observe(stale);
    manager.observe(current);
    await manager.unload();
    await manager.load();
    client.client.users.cache.set("1", stale);
    client.fetchUser = vi.fn(async id => (id === "1" ? user(id, "changed") : current));
    const result = await manager.search("hello", { limit: 1 });
    expect(result.matches.map(record => record.id)).toEqual(["2"]);
    expect(client.fetchUser).toHaveBeenCalledWith("1", { cache: false });
    expect((await manager.search("changed")).matches[0].id).toBe("1");
    await manager.flush();
    expect((await manager.search("hello")).matches.map(record => record.id)).toEqual(["2"]);
    client.client.users.cache.clear();
    client.fetchUser.mockResolvedValue(null);
    expect((await manager.search("changed")).matches[0].user).toBeNull();
    expect((await manager.search("changed", { live: true })).matches).toEqual([]);
    client.fetchUser.mockRejectedValue(Object.assign(new TypeError("offline"), { code: "ETIMEDOUT" }));
    expect((await manager.search("changed")).complete).toBe(false);
    expect(await manager.search("changed", { live: true })).toMatchObject({ complete: false, matches: [] });
});

test("keeps historical names behind current holders and excludes them from transfers", async () => {
    manager.observe(user("1", "same"));
    manager.observe(user("2", "same"));
    await manager.flush();
    client.fetchUser = async id => (id === "1" ? null : user(id, "same"));
    const history = await manager.search("same");
    expect(history.matches.map(record => record.id)).toEqual(["2", "1"]);
    const live = await manager.search("same", { live: true });
    expect(live.exactCount).toBe(1);
    expect(live.matches.map(record => record.id)).toEqual(["2"]);
});

test("reports incomplete discovery and limits verification even for identical display names", async () => {
    const group = guild("one");
    const members = Array.from({ length: 51 }, (_, i) =>
        member(group, user(String(i + 1), "person" + i, "Smith"), null)
    );
    client.searchGuildMembers = async () => members.slice(0, 50);
    const result = await manager.search("Smith", { onlyMembers: true, limit: 1 });
    expect(result).toMatchObject({ complete: false, exactCount: 51 });
    expect(result.matches[0].id).toBe("1");
    client.searchGuildMembers = async () => [];
    client.fetchUser = vi.fn(async id => group.members.cache.get(id).user);
    const live = await manager.search("Smith", { live: true, limit: 51 });
    expect(live.complete).toBe(false);
    expect(live.matches).toHaveLength(50);
    expect(client.fetchUser).toHaveBeenCalledTimes(50);
});

test("a gateway event wins over a shared in-flight refresh across a flush", async () => {
    let finish;
    client.fetchUser = vi.fn(
        () =>
            new Promise(resolve => {
                finish = resolve;
            })
    );
    const options = { live: true, searchMembers: false };
    const first = manager.getUser("1", options),
        second = manager.getUser("1", options);
    manager.observe(user("1", "new"));
    await manager.flush();
    finish(user("1", "old"));
    expect((await Promise.all([first, second])).map(record => record.username)).toEqual(["new", "new"]);
    expect(client.fetchUser).toHaveBeenCalledOnce();
    await manager.flush();
    expect(await manager.user_db.fetchMany(["1"])).toMatchObject([{ username: "new" }]);
});

test("bounds persistence, paged fuzzy reads and cold display requests", async () => {
    const writes = vi.spyOn(manager.user_db, "upsertMany");
    for (let i = 1; i <= 501; i++) {
        manager.observe(user(String(i), i === 501 ? "dragonfly" : "other"));
    }
    await manager.flush();
    expect(writes.mock.calls.map(([records]) => records.length)).toEqual([250, 250, 1]);
    const pages = vi.spyOn(manager.user_db, "listNames");
    expect((await manager.search("dragon")).matches[0].id).toBe("501");
    expect(pages).toHaveBeenCalledTimes(3);
    const reads = vi.spyOn(manager.user_db, "fetchMany");
    let active = 0,
        peak = 0;
    client.fetchUser = vi.fn(async id => {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return user(id, "cold");
    });
    const ids = Array.from({ length: 12 }, (_, i) => String(i + 502));
    const input = [...ids, ...ids, "1", "unknown", "0"];
    expect((await manager.getUsers(input)).size).toBe(13);
    expect(peak).toBe(5);
    expect(reads).toHaveBeenCalledOnce();
    await manager.getUsers(input);
    expect(client.fetchUser).toHaveBeenCalledTimes(12);
});

test("failed final persistence still closes the database and unloads components", async () => {
    manager.observe(user("1", "first"));
    const failure = new TypeError("write rejected");
    vi.spyOn(manager.user_db, "upsertMany").mockRejectedValue(failure);
    await expect(client._unloadManagers()).rejects.toBe(failure);
    expect(manager.user_db).toBeUndefined();
    expect(manager._loop.running).toBe(false);
    expect(client.components.has("manager")).toBe(false);
    await expect(manager.getUsers(["1"])).rejects.toThrow("stopped");
});

test("handles backward clock steps without failing batch upsert", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(2000);
    manager.observe(user("1", "first"));

    nowSpy.mockReturnValue(1000);
    manager.observe(user("1", "renamed"));

    await manager.flush();
    expect(await manager.user_db.fetchMany(["1"])).toMatchObject([
        { id: "1", username: "renamed", firstSeen: 1000, lastSeen: 2000, updatedAt: 2000 }
    ]);
    nowSpy.mockRestore();
});

test("skips full table scans on exact matches and avoids forced REST checks for live guild members", async () => {
    const group = guild("g1");
    const account = user("1", "alice");
    member(group, account, "ali");
    manager.observe(account);
    await manager.flush();

    client.searchGuildMembers = vi.fn(async () => []);
    const listNames = vi.spyOn(manager.user_db, "listNames");
    const fetchUser = vi.spyOn(client, "fetchUser");

    const exact = await manager.search("alice", { guildId: "g1", limit: 2, stopOnExact: true });
    expect(exact.matches.map(record => record.id)).toEqual(["1"]);
    expect(listNames).not.toHaveBeenCalled();
    expect(fetchUser).not.toHaveBeenCalled();

    const exactOnly = await manager.search("missing", { guildId: "g1", limit: 1, fuzzy: false, stopOnExact: true });
    expect(exactOnly.matches).toEqual([]);
    expect(listNames).not.toHaveBeenCalled();
    expect(fetchUser).not.toHaveBeenCalled();
});

test("fuzzy-matches unicode usernames in guild cache and database", async () => {
    const group = guild("g1");
    member(group, user("1", "алекс"), null);
    manager.observe(user("2", "猫ねこ"));
    await manager.flush();

    client.searchGuildMembers = async () => [];
    client.fetchUser = async id => user(id, id === "2" ? "猫ねこ" : "алекс");

    expect((await manager.search("алек", { guildId: "g1", onlyMembers: true })).matches.map(r => r.id)).toEqual(["1"]);
    expect((await manager.search("猫")).matches.map(r => r.id)).toEqual(["2"]);
});

test("updates pending snapshot when guild search returns a fresher identity", async () => {
    const group = guild("g1");
    manager.observe(user("1", "oldname"));

    client.searchGuildMembers = async () => [{ id: "1", user: user("1", "newname"), guild: group, nickname: "nick" }];

    const result = await manager.search("newname", { guildId: "g1", onlyMembers: true });
    expect(result.matches[0].username).toBe("newname");
    await manager.flush();
    expect(await manager.user_db.fetchMany(["1"])).toMatchObject([{ id: "1", username: "newname" }]);
});

test("searchMembers false skips guilds while still searching stored users", async () => {
    const group = guild("g1");
    member(group, user("1", "inserver"), null);
    manager.observe(user("2", "offserver"));
    await manager.flush();

    client.searchGuildMembers = vi.fn(async () => []);
    client.fetchUser = vi.fn(async id => user(id, "offserver"));

    expect((await manager.search("offserver", { searchMembers: false })).matches.map(r => r.id)).toEqual(["2"]);
    expect((await manager.search("inserver", { onlyMembers: true, searchMembers: false })).matches).toEqual([]);
    expect(client.searchGuildMembers).not.toHaveBeenCalled();
});

test("skips incomplete cached members and fetches fresh member data instead", async () => {
    const group = guild("g1");
    const partial = { id: "1", user: { id: "1", partial: true, username: "broken" }, guild: group, nickname: "old" };
    const complete = { id: "1", user: user("1", "fresh"), guild: group, nickname: "new" };
    group.members.cache.set("1", partial);

    client.fetchMember = vi.fn(async () => complete);
    const result = await manager.getUser("1", { guildId: "g1", onlyMembers: true });
    expect(result.username).toBe("fresh");
    expect(result.nickname).toBe("new");
    expect(client.fetchMember).toHaveBeenCalledWith(group, "1");
});
