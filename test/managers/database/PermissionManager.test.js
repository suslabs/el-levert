import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

import PermissionRevisionTargets from "../../../src/managers/database/revision/PermissionRevisionTargets.js";

let runtime;
let PermissionManager;
let DisabledGroup;
let OwnerGroup;
let OwnerUser;
let managers;

async function createManager(enabled = true) {
    const manager = new PermissionManager(enabled);
    runtime.client.permManager = manager;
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

    PermissionManager = (await import("../../../src/managers/database/PermissionManager.js")).default;
    ({ DisabledGroup, OwnerGroup, OwnerUser } =
        await import("../../../src/structures/permission/PermissionDefaults.js"));

    managers = [];

    runtime.client.owner = "owner-id";
    runtime.client.fetchUser = id => {
        if (id === "404") {
            throw new TypeError("not found");
        }

        return { id, username: `name-${id}`, bot: false, globalName: null };
    };
});

afterEach(async () => {
    for (const manager of managers) {
        await manager.unload();
    }

    await cleanupRuntime(runtime);
});

describe("PermissionManager", () => {
    test("uses the real sqlite database for group and user lifecycle flows", async () => {
        const manager = await createManager();

        expect(manager.owner.user).toBe("owner-id");
        expect(manager.isOwner("owner-id")).toBe(true);
        expect(manager.allowed(5, "mod")).toBe(true);
        expect(manager.getLevelName(5)).toBe("mod");
        expect(manager.getLevelName(8)).toBe("admin");
        expect(manager.getLevelName(99)).toBeNull();
        expect(manager.resolveLevel("mod")).toBe(5);
        expect(manager.resolveLevel(-1, true, true)).toBe(0);
        expect(manager.checkPerm(-1, true, true)).toBe(0);
        expect(manager.checkPerm("5", false)).toEqual([null, "Invalid permission level"]);
        expect(() => manager.checkPerm("5")).toThrow("Invalid permission level");
        expect(() => manager.resolveLevel("unknown")).toThrow("Unknown level name");
        expect(await manager.fetch("owner-id")).toEqual([OwnerGroup]);

        const mods = await manager.addGroup("mods", 5, true);
        const admins = await manager.addGroup("admins", 8, true);

        await manager.add(mods, "123", true);
        await manager.add(admins, "123", true);
        await manager.add(mods, "404", true);

        expect(await manager.maxLevel("123")).toBe(8);
        expect(await manager.maxLevel(await manager.fetch("123"))).toBe(8);
        expect(await manager.isInGroup("mods", "123", true)).toBeTruthy();
        expect(await manager.isInGroup(OwnerGroup.name, "owner-id")).toBe(true);
        expect(await manager.isInGroup("mods", "owner-id")).toBe(false);
        expect(await manager.isInGroup(OwnerGroup.name, "123")).toBe(false);

        const { items: groups } = await manager.listGroups({ fetchUsernames: true }, { all: true });
        expect(groups).toMatchObject([
            { name: "owner", users: [{ user: "owner-id", username: "name-owner-id" }] },
            { name: "admins", users: [{ user: "123", username: "name-123" }] },
            {
                name: "mods",
                users: [
                    { user: "123", username: "name-123" },
                    { user: "404", username: "NOT FOUND" }
                ]
            }
        ]);

        const renamed = await manager.updateGroup(mods, "helpers", 6, true);
        expect(renamed).toMatchObject({ name: "helpers", level: 6 });
        expect(await manager.fetchGroup("mods")).toBeNull();
        expect(await manager.fetchGroup("helpers")).toMatchObject({ level: 6 });

        expect(await manager.remove(renamed, "404", true)).toBe(true);
        expect(await manager.remove(admins, "404")).toBe(false);
        expect(await manager.removeAll("123")).toBe(true);

        const infoSpy = vi.spyOn(runtime.client.logger, "info").mockImplementation(() => runtime.client.logger);
        await manager.add(admins, "789", true);
        expect(infoSpy).toHaveBeenCalledWith('Added user: 789 to group: "admins".');
        await manager.remove(admins, "789", true);
        expect(infoSpy).toHaveBeenCalledWith('Removed user: 789 from group: "admins".');

        infoSpy.mockClear();
        expect(await manager.removeAll("789")).toBe(false);
        expect(infoSpy).not.toHaveBeenCalled();

        await manager.removeGroup(renamed, true);
        expect(await manager.fetchGroup("helpers")).toBeNull();
    });

    test("loads only the page's memberships and resolves each visible account once", async () => {
        const manager = await createManager();
        const admins = await manager.addGroup("admins", 8, true);
        const mods = await manager.addGroup("mods", 5, true);
        const helpers = await manager.addGroup("helpers", 5, true);
        await manager.addGroup("empty", 2, true);
        await manager.add(admins, "off-page", true);
        await manager.add(mods, "shared", true);
        await manager.add(helpers, "shared", true);

        const lookup = vi.spyOn(runtime.client.userManager, "getUsers");
        const list = vi.spyOn(manager.perm_db.userQueries.list, "all");
        const options = { fetchUsernames: true };

        const first = await manager.listGroups(options, 1);
        expect(first.totalCount).toBe(5);
        expect(first.items).toMatchObject([{ name: "owner", users: [{ username: "name-owner-id" }] }]);
        expect(first.items[0]).not.toBe(OwnerGroup);
        expect(first.items[0].users[0]).not.toBe(manager.owner);
        expect(manager.owner.username).toBe("");
        expect(list).not.toHaveBeenCalled();
        expect(lookup.mock.calls).toEqual([[new Set(["owner-id"])]]);
        lookup.mockClear();

        const page = await manager.listGroups(options, { page: 2, limit: 2 });
        expect(page.totalCount).toBe(5);
        expect(page.items).toMatchObject([
            { name: "helpers", users: [{ user: "shared", username: "name-shared" }] },
            { name: "mods", users: [{ user: "shared", username: "name-shared" }] }
        ]);
        expect(page.items[0].users[0].id).not.toBe(page.items[1].users[0].id);
        expect(list.mock.calls).toEqual([[{ $groups: JSON.stringify(["helpers", "mods"]) }]]);
        expect(lookup.mock.calls).toEqual([[new Set(["shared"])]]);

        expect(await manager.listGroups(options, { offset: 5 })).toEqual({ totalCount: 5, items: [] });
        expect(list).toHaveBeenCalledTimes(1);
        expect((await manager.listGroups(options, { offset: 4 })).items).toMatchObject([{ name: "empty", users: [] }]);

        manager.owner = OwnerUser.user;
        const unnamed = await manager.listGroups({}, 1);
        expect(unnamed.totalCount).toBe(4);
        expect(unnamed.items).toMatchObject([{ name: "admins", users: [{ user: "off-page", username: "" }] }]);
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    test("checks stored permission existence for groups and users", async () => {
        const manager = await createManager();

        await manager.addGroup("mods", 5, true);
        await manager.addGroup("admins", 8, true);
        await manager.add(await manager.fetchGroup("mods"), "123", true);

        expect(await manager.groupExists("mods")).toBe(true);
        expect(await manager.groupExists("missing")).toBe(false);
        expect(await manager.groupExists(["mods", "missing", "admins"])).toEqual([true, false, true]);
        expect(await manager.userExists("123")).toBe(true);
        expect(await manager.userExists("ghost")).toBe(false);
        expect(await manager.userExists(["123", "ghost"])).toEqual([true, false]);
        expect(await manager.groupExists([])).toEqual([]);
        expect(await manager.userExists(["owner-id", "123"])).toEqual([false, true]);
    });

    test("rolls back group updates when a transactional write fails", async () => {
        const manager = await createManager();
        const mods = await manager.addGroup("mods", 5, true);

        await manager.add(mods, "123", true);

        const originalUpdateGroup = manager.perm_db.updateGroup;
        manager.perm_db.updateGroup = vi.fn(async function (group, newGroup) {
            await originalUpdateGroup.call(this, group, newGroup);
            throw new Error("update failed");
        });

        await expect(manager.updateGroup(mods, "helpers", 6, true)).rejects.toThrow("update failed");

        expect(await manager.fetchGroup("mods")).toMatchObject({ name: "mods", level: 5 });
        expect(await manager.fetchGroup("helpers")).toBeNull();
        expect((await manager.fetch("123")).map(group => group.name)).toEqual(["mods"]);
    });

    test("uses current levels and memberships for stale group edits and their revisions", async () => {
        const manager = await createManager();
        const stale = await manager.addGroup("helpers", 3, true);
        await manager.updateGroup(stale, null, 4, true);
        await manager.add(stale, "123", true);

        await expect(manager.updateGroup(stale, null, 4, true)).rejects.toThrow("same level");

        const renamed = await manager.updateGroup(stale, "guides", null, true);
        expect(renamed).toMatchObject({ name: "guides", level: 4 });
        expect(await manager.isInGroup("guides", "123")).toBe(true);

        const subject = await manager.revisions.findSubject({
            target: PermissionRevisionTargets.group,
            name: "guides"
        });
        const latest = await manager.revisions.fetchLatest(subject);
        expect(latest.snapshot).toMatchObject({ name: "guides", level: 4 });
        expect(latest.changed).toEqual(["name"]);

        const user = await manager.revisions.findSubject({
            target: PermissionRevisionTargets.user,
            user: "123",
            group: "guides"
        });
        const membership = await manager.revisions.fetchLatest(user);
        expect(membership.snapshot).toMatchObject({ user: "123", group: "guides" });
    });

    test("keeps owner-only commands available to the owner with permissions disabled", async () => {
        const manager = await createManager(false);
        const Command = (await import("../../../src/structures/command/Command.js")).default;

        class OwnerCommand extends Command {
            handler(ctx) {
                return ctx.perm;
            }
        }

        const command = new OwnerCommand({ name: "owner", ownerOnly: true });

        expect(await manager.fetch("owner-id")).toEqual([OwnerGroup]);
        expect(await manager.maxLevel("other-user")).toBe(manager.getLevels().default);
        await expect(command.execute({ message: { author: { id: "owner-id" } } })).resolves.toBe(
            manager.getLevels().owner
        );
        const denied = await command.execute({ message: { author: { id: "other-user" } } });
        expect(denied.render(true)).toContain("Only the bot owner");
    });

    test("covers disabled and error paths without mocking the database layer", async () => {
        const manager = await createManager();

        expect(manager.checkName(123, false)).toEqual(["123", null]);
        expect(manager.checkName("owner", false, false)[1]).toContain("owner");
        expect(manager.checkLevel(0, false)[1]).toContain("higher");
        expect(manager.checkLevel(manager.getLevels().owner, false, false)[1]).toContain("higher");
        expect(() => manager.allowed("5", "mod")).toThrow("Invalid permission level");
        expect(() => manager.allowed(5, 1.5)).toThrow("Invalid level");

        await expect(manager.fetchGroup("missing", true)).rejects.toThrow("Group doesn't exist");
        await expect(manager.addGroup("owner", manager.getLevels().owner, true)).rejects.toThrow();

        const mods = await manager.addGroup("mods", 5, true);
        await expect(manager.addGroup("mods", 6, true)).rejects.toThrow("Group already exists");
        await expect(manager.add(OwnerGroup, "123")).rejects.toThrow();
        await expect(manager.remove(OwnerGroup, "123")).rejects.toThrow();
        await expect(manager.removeGroup(OwnerGroup)).rejects.toThrow();
        await expect(manager.updateGroup(OwnerGroup, "new_owner", null)).rejects.toThrow("Can't update");

        await expect(manager.remove(mods, "123", true)).rejects.toThrow("wasn't a part");
        await expect(manager.removeGroup({ name: "ghost" }, true)).rejects.toThrow("Group doesn't exist");
        await expect(manager.updateGroup(mods, "mods", null, true)).rejects.toThrow("same name");
        await expect(manager.updateGroup(mods, null, mods.level, true)).rejects.toThrow("same level");

        const disabled = await createManager(false);
        expect(disabled.getLevels().default).toBe(disabled.disabledLevel);
        expect(await disabled.fetch("whoever")).toEqual([DisabledGroup]);
        expect(await disabled.fetchGroup("anything")).toBe(DisabledGroup);
        expect(await disabled.userExists("whoever")).toBe(false);
        expect(await disabled.groupExists("anything")).toBe(false);
        expect(await disabled.isInGroup("mods", "123")).toBe(false);
        expect(disabled.allowed(0, "admin")).toBe(true);

        manager.owner = OwnerUser.user;
        expect(manager.isOwner("0")).toBe(false);
        expect(manager.isOwner("")).toBe(false);
        expect(await manager.fetch("0")).toBeNull();
        expect(await manager.listGroups()).not.toBeNull();
    });

    test("validates user IDs, hardens owner checks, and enforces separate tier and self policies", async () => {
        const manager = await createManager();

        expect(manager.checkUserId("  alice-id  ")).toBe("alice-id");
        expect(manager.checkUserId(" ", false)).toEqual([null, "Invalid user ID"]);
        expect(manager.checkUserId(OwnerUser.user, false)).toEqual([null, "Invalid user ID"]);
        expect(() => manager.checkUserId(null)).toThrow("Invalid user ID");
        expect(() => manager.checkUserId(123)).toThrow("Invalid user ID");

        expect(manager.isOwner("  owner-id  ")).toBe(true);
        expect(manager.isOwner("0")).toBe(false);
        expect(manager.isOwner(null)).toBe(false);
        expect(() => (manager.owner = "")).toThrow("Invalid user ID");

        expect(() => manager.setManagePolicy({ allowSameLevel: "yes" })).toThrow("same-level");
        expect(() => manager.setManagePolicy({ allowSelf: 1 })).toThrow("self-administration");
        expect(() => manager.setManagePolicy({ mode: "bogus" })).toThrow("permission manage mode");

        const mods = await manager.addGroup("mods", 5, true);
        const admins = await manager.addGroup("admins", 8, true);
        await manager.add(admins, "admin-1", true);

        expect(manager.manageMode).toBe("strict");
        expect(manager.allowSelfManage).toBe(false);
        expect(manager.canManageLevel(8, 7)).toBe(true);
        expect(manager.canManageLevel(8, 8)).toBe(false);
        expect(manager.canManageLevel(8, "admin")).toBe(false);
        expect(manager.canManageLevel(manager.getLevels().owner, manager.getLevels().owner)).toBe(true);

        expect(manager.canManageUser("admin-1", "alice")).toBe(true);
        expect(manager.canManageUser("admin-1", " admin-1 ")).toBe(false);
        expect(manager.canManageUser("owner-id", "owner-id")).toBe(true);
        expect(await manager.canManageGroup("admin-1", admins)).toBe(false);
        expect(await manager.canManageGroup("admin-1", mods)).toBe(true);
        expect(await manager.canManageGroup("owner-id", admins)).toBe(true);

        expect(() => manager.canManageUser("", "alice")).toThrow("Invalid user ID");
        await expect(manager.canManageGroup("admin-1", null)).rejects.toThrow("Group doesn't exist");
        await expect(manager.add(mods, "0")).rejects.toThrow("Invalid user ID");
        await expect(manager.removeAll("")).rejects.toThrow("Invalid user ID");

        manager.setManagePolicy({ allowSameLevel: true });
        expect(manager.manageMode).toBe("same_level");
        expect(manager.allowSelfManage).toBe(false);
        expect(manager.canManageLevel(8, 8)).toBe(true);
        expect(manager.canManageLevel(8, 9)).toBe(false);
        expect(manager.canManageLevel(8, manager.getLevels().owner)).toBe(false);
        expect(manager.canManageUser("admin-1", "admin-1")).toBe(false);

        manager.setManagePolicy({ allowSelf: true });
        expect(manager.manageMode).toBe("same_level");
        expect(manager.allowSelfManage).toBe(true);
        expect(manager.canManageUser("admin-1", "admin-1")).toBe(true);
        expect(await manager.canManageGroup("admin-1", admins)).toBe(true);

        const disabled = await createManager(false);
        expect(disabled.canManageLevel(0, 999)).toBe(true);
        expect(disabled.canManageUser("", "")).toBe(true);
        expect(await disabled.canManageGroup("", "anything")).toBe(true);
    });

    test("separates permission admission from holding mod/admin rank", async () => {
        const manager = await createManager();
        const mods = await manager.addGroup("mods", 5, true);
        const admins = await manager.addGroup("admins", 8, true);

        await manager.add(mods, "mod-1", true);
        await manager.add(admins, "admin-1", true);

        expect(await manager.isMod("user-1")).toBe(false);
        expect(await manager.isAdmin("user-1")).toBe(false);
        expect(await manager.isMod("mod-1")).toBe(true);
        expect(await manager.isAdmin("mod-1")).toBe(false);
        expect(await manager.isMod("admin-1")).toBe(true);
        expect(await manager.isAdmin("admin-1")).toBe(true);
        expect(await manager.isMod("owner-id")).toBe(true);
        expect(await manager.isAdmin("owner-id")).toBe(true);

        const disabled = await createManager(false);
        expect(disabled.allowed(0, "mod")).toBe(true);
        expect(disabled.allowed(0, "admin")).toBe(true);
        expect(await disabled.hasLevel("user-1", "mod")).toBe(false);
        expect(await disabled.isMod("user-1")).toBe(false);
        expect(await disabled.isAdmin("user-1")).toBe(false);
        expect(await disabled.isMod("owner-id")).toBe(true);
        expect(await disabled.isAdmin("owner-id")).toBe(true);
        await expect(disabled.hasLevel("owner-id", "unknown")).rejects.toThrow("Unknown level name");
        await expect(disabled.hasLevel("user-1", "unknown")).rejects.toThrow("Unknown level name");
    });

    test("inspects revert plans read-only without altering state or audit records", async () => {
        const manager = await createManager();
        const mods = await manager.addGroup("mods", 5, true);
        await manager.updateGroup(mods, "helpers", 9, true);
        await manager.add(await manager.fetchGroup("helpers"), "alice-id", true);

        const beforeAudit = await manager.audit({}, { all: true });
        const groupPlan = await manager.inspectRevert({ target: "permission_group", name: "helpers" });

        expect(groupPlan.currentGroup).toMatchObject({ name: "helpers", level: 9 });
        expect(groupPlan.restored).toMatchObject({ name: "mods", level: 5 });

        const userPlan = await manager.inspectRevert({
            target: "permission_user",
            user: "alice-id",
            group: "helpers"
        });
        expect(userPlan.targetGroup).toMatchObject({ name: "helpers", level: 9 });
        expect(userPlan.restored).toBeNull();

        const afterAudit = await manager.audit({}, { all: true });
        expect(afterAudit.totalCount).toBe(beforeAudit.totalCount);
        expect(await manager.fetchGroup("helpers")).toMatchObject({ level: 9 });
        expect(await manager.isInGroup("helpers", "alice-id")).toBeTruthy();

        await expect(manager.inspectRevert({ target: "permission_group", name: "missing" })).rejects.toThrow(
            "doesn't exist"
        );
    });
});
