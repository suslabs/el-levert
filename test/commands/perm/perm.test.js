import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
    addAdmin,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";
import PermissionError from "../../../src/errors/PermissionError.js";

let runtime;
let adminMsg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
    await addAdmin(runtime);

    adminMsg = createCommandMessage("%perm", {
        author: {
            id: "admin-user",
            username: "admin"
        }
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("perm command", () => {
    test("shows the real permission subcommand help", async () => {
        const command = getCommand(runtime, "perm");
        const out = await renderCommandReply(runtime, command, "", { msg: adminMsg });

        expect(out.content).toContain("add_group");
        expect(out.content).toContain("remove_all");
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let command;
    let adminMsg;
    let ownerMsg;
    let userMsg;

    async function run(args, msg = adminMsg) {
        return await renderCommandContent(runtime, command, args, { msg });
    }

    beforeEach(async () => {
        runtime = await createCommandRuntime({
            loadVMs: false
        });
        command = getCommand(runtime, "perm");

        await addAdmin(runtime);

        adminMsg = createCommandMessage("%perm", {
            author: {
                id: "admin-user",
                username: "admin"
            }
        });

        ownerMsg = createCommandMessage("%perm", {
            author: {
                id: "owner-id",
                username: "owner"
            }
        });

        userMsg = createCommandMessage("%perm", {
            author: {
                id: "user-1",
                username: "alex"
            }
        });
    }, 30000);

    afterEach(async () => {
        vi.restoreAllMocks();
        await cleanupRuntime(runtime);
    }, 30000);

    describe("perm command branches", () => {
        test("covers add_group validation, permission, success, and manager failures", async () => {
            expect(await run("add_group")).toContain("<group_name> <level>");
            expect(await run("add_group bad* 4")).toContain("must consist");
            expect(await run("add_group mods nope")).toContain("Invalid group level");
            expect(await run("add_group admins2 8")).toContain("higher than or equal to your own");
            expect(await run("add_group bosses 9")).toContain("higher than or equal to your own");

            expect(await run("add_group mods 5")).toContain("Added group");
            expect(await run("add_group mods 5")).toContain("already exists");

            vi.spyOn(runtime.client.permManager, "addGroup").mockRejectedValueOnce(
                new PermissionError("Manager failed")
            );
            expect(await run("add_group helpers 4")).toContain("Manager failed");
        });

        test("covers add validation, missing data, membership checks, and error handling", async () => {
            await runtime.client.permManager.addGroup("mods", 5, true);
            await runtime.client.permManager.addGroup("bosses", 9, true);

            expect(await run("add")).toContain("group_name");
            expect(await run("add bad* alice")).toContain("must consist");
            expect(await run("add missing alice")).toContain("doesn't exist");
            expect(await run("add bosses alice")).toContain("higher than or equal to your own");

            runtime.client.findUsers = async () => [];
            expect(await run("add mods ghost")).toContain("User `ghost` not found");

            runtime.client.findUsers = async () => [
                {
                    id: "alice-id",
                    user: {
                        id: "alice-id",
                        username: "alice"
                    }
                }
            ];

            expect(await run("add mods alice")).toContain("Added user alice");
            expect(await run("add mods alice")).toContain("already a part");

            runtime.client.findUsers = async () => [
                {
                    id: "carol-id",
                    user: {
                        id: "carol-id",
                        username: "carol"
                    }
                }
            ];

            vi.spyOn(runtime.client.permManager, "add").mockRejectedValueOnce(new PermissionError("Insert failed"));
            expect(await run("add mods carol")).toContain("Insert failed");
        });

        test("covers check and list output for self, other users, and empty results", async () => {
            const mods = await runtime.client.permManager.addGroup("mods", 5, true);
            const helpers = await runtime.client.permManager.addGroup("helpers", 4, true);
            await runtime.client.permManager.add(mods, "alice-id", true);
            await runtime.client.permManager.add(helpers, "alice-id", true);

            expect(await run("check", userMsg)).toContain("You have **no** permissions");

            const selfCheck = await renderCommandReply(runtime, command, "check", { msg: adminMsg });
            expect(selfCheck.content).toContain("You have the following permissions");

            const otherCheck = await renderCommandReply(runtime, command, "check alice", { msg: adminMsg });
            expect(otherCheck.content).toContain("User `alice` has the following permissions");
            expect(otherCheck.embeds[0].description).toContain("1.");
            expect(otherCheck.embeds[0].description).toContain("2.");

            const unknownCheck = await run("check ghost");
            expect(unknownCheck).toContain("User `ghost` has **no** permissions");

            const listed = await renderCommandReply(runtime, command, "list", { msg: adminMsg });
            expect(listed.content).toContain("Registered permissions");
            expect(listed.embeds).toHaveLength(1);

            vi.spyOn(runtime.client.permManager, "listGroups").mockResolvedValueOnce(null);
            expect(await run("list")).toContain("**No** permissions are registered");
        });

        test("covers remove validation, permissions, missing membership, success, and manager failures", async () => {
            const mods = await runtime.client.permManager.addGroup("mods", 5, true);
            const bosses = await runtime.client.permManager.addGroup("bosses", 9, true);

            await runtime.client.permManager.add(mods, "alice-id", true);
            await runtime.client.permManager.add(bosses, "boss-id", true);

            expect(await run("remove")).toContain("group_name");
            expect(await run("remove bad* alice")).toContain("must consist");

            runtime.client.findUsers = async () => [];
            expect(await run("remove mods ghost")).toContain("User `ghost` not found");

            runtime.client.findUsers = async query => [
                {
                    id: `${query}-id`,
                    user: {
                        id: `${query}-id`,
                        username: query
                    }
                }
            ];

            expect(await run("remove missing alice")).toContain("doesn't exist");
            expect(await run("remove bosses boss")).toContain("higher than or equal to your own");
            expect(await run("remove mods nobody")).toContain("is not in group");
            expect(await run("remove mods alice --skip")).toContain("Removed user alice");

            await runtime.client.permManager.add(mods, "alice-id", true);
            vi.spyOn(runtime.client.permManager, "remove").mockRejectedValueOnce(new PermissionError("Removal failed"));
            expect(await run("remove mods alice --skip")).toContain("Removal failed");
        });

        test("covers remove_all branches for missing users, owner fallback, permission checks, and empty removals", async () => {
            const mods = await runtime.client.permManager.addGroup("mods", 5, true);
            const bosses = await runtime.client.permManager.addGroup("bosses", 9, true);

            await runtime.client.permManager.add(mods, "alice-id", true);
            await runtime.client.permManager.add(bosses, "boss-id", true);

            expect(await run("remove_all")).toContain("<user>");

            runtime.client.findUsers = async () => [];
            expect(await run("remove_all ghost")).toContain("User `ghost` not found");

            vi.spyOn(runtime.client.permManager, "removeAll").mockResolvedValueOnce(true);
            expect(await run("remove_all ghost", ownerMsg)).toContain("Tried removing by verbatim input");

            vi.spyOn(runtime.client.permManager, "removeAll").mockResolvedValueOnce(false);
            expect(await run("remove_all ghost", ownerMsg)).toContain("doesn't have any permissions");

            runtime.client.findUsers = async query => [
                {
                    id: `${query}-id`,
                    user: {
                        id: `${query}-id`,
                        username: query
                    }
                }
            ];

            expect(await run("remove_all boss")).toContain("higher than or equal to your own");
            expect(await run("remove_all alice")).toContain("Removed alice");
            expect(await run("remove_all alice")).toContain("doesn't have any permissions");
            expect(await run("remove_all owner", ownerMsg)).toContain("other than being the bot owner");
        });

        test("covers remove_group validation, permission checks, success, and manager failures", async () => {
            await runtime.client.permManager.addGroup("mods", 5, true);
            await runtime.client.permManager.addGroup("bosses", 9, true);

            expect(await run("remove_group")).toContain("group_name");
            expect(await run("remove_group bad*")).toContain("must consist");
            expect(await run("remove_group missing")).toContain("doesn't exist");
            expect(await run("remove_group bosses")).toContain("higher than or equal to yours");
            expect(await run("remove_group mods")).toContain("Removed group");

            await runtime.client.permManager.addGroup("helpers", 4, true);
            vi.spyOn(runtime.client.permManager, "removeGroup").mockRejectedValueOnce(
                new PermissionError("Delete failed")
            );
            expect(await run("remove_group helpers")).toContain("Delete failed");
        });

        test("covers update_group validation, unchanged markers, conflicts, permission checks, and success", async () => {
            await runtime.client.permManager.addGroup("mods", 5, true);
            await runtime.client.permManager.addGroup("helpers", 4, true);

            expect(await run("update_group")).toContain("group_name");
            expect(await run("update_group bad* helpers 4")).toContain("must consist");
            expect(await run("update_group missing helpers 4")).toContain("doesn't exist");
            expect(await run("update_group mods bad* 4")).toContain("must consist");
            expect(await run("update_group mods unchanged nope")).toContain("Invalid group level");
            expect(await run("update_group mods unchanged unchanged")).toContain("No group changes provided");
            expect(await run("update_group admins helpers 4")).toContain("higher than or equal to your own");
            expect(await run("update_group mods unchanged 9")).toContain("higher than or equal to your own");
            expect(await run("update_group mods unchanged 5")).toContain("same level");
            expect(await run("update_group mods helpers 6")).toContain("already exists");
            expect(await run("update_group mods unchanged 6")).toContain("Updated group");

            await runtime.client.permManager.addGroup("writers", 3, true);
            vi.spyOn(runtime.client.permManager, "updateGroup").mockRejectedValueOnce(
                new PermissionError("Update failed")
            );
            expect(await run("update_group writers scribes 4")).toContain("Update failed");
        });

        test("checkLevel helper handles valid, null, and forbidden levels across strict and same-level modes", () => {
            const command = getCommand(runtime, "perm"),
                ctx = { perm: 5 };

            expect(command.checkLevel(ctx, null, "do action")).toBeNull();
            expect(command.checkLevel(ctx, 4, "do action")).toBeNull();

            const defaultErr = command.checkLevel(ctx, 5, "manage");
            expect(defaultErr.render(true)).toContain(
                "Can't manage with a level that is higher than or equal to your own. (**5** \\<= **5**)"
            );

            const customErr = command.checkLevel(ctx, 6, "remove", {
                pronoun: "yours",
                connector: "at"
            });
            expect(customErr.render(true)).toContain(
                "Can't remove at a level that is higher than or equal to yours. (**5** \\<= **6**)"
            );

            runtime.client.permManager.setManagePolicy({ allowSameLevel: true });

            expect(command.checkLevel(ctx, 5, "manage")).toBeNull();

            const sameTierErr = command.checkLevel(ctx, 6, "remove", {
                pronoun: "yours",
                connector: "at"
            });
            expect(sameTierErr.render(true)).toContain(
                "Can't remove at a level that is higher than yours. (**5** \\< **6**)"
            );
        });

        test("parent self and user identity helpers enforce policy and mention parsing", async () => {
            const command = getCommand(runtime, "perm"),
                mods = await runtime.client.permManager.addGroup("mods", 5, true),
                admins = await runtime.client.permManager.fetchGroup("admins");

            const actorCtx = { author: { id: "admin-user" }, guildId: null };

            expect(command.checkSelfUser(actorCtx, null, "act")).toBeNull();
            expect(command.checkSelfUser(actorCtx, "alice-id", "act")).toBeNull();
            expect(command.checkSelfUser(actorCtx, "admin-user", "modify self").render(true)).toContain(
                "Can't modify self."
            );

            await expect(command.checkSelfGroup(actorCtx, null, "edit")).resolves.toBeNull();
            await expect(command.checkSelfGroup(actorCtx, mods, "edit mods")).resolves.toBeNull();
            expect((await command.checkSelfGroup(actorCtx, admins, "edit admins")).render(true)).toContain(
                "Can't edit admins."
            );

            expect(command.parseFallbackUserId("  <@123456789012345678>  ")).toBe("123456789012345678");
            expect(command.parseFallbackUserId("<@!123456789012345678>")).toBe("123456789012345678");
            expect(command.parseFallbackUserId("ghost")).toBe("ghost");
            expect(command.parseFallbackUserId("   ")).toBeNull();
            await expect(command.findTargetUser(actorCtx, "   ")).resolves.toBeNull();

            runtime.client.permManager.setManagePolicy({ allowSelf: true });
            expect(command.checkSelfUser(actorCtx, "admin-user", "modify self")).toBeNull();
            await expect(command.checkSelfGroup(actorCtx, admins, "edit admins")).resolves.toBeNull();
        });

        test("enforces independent tier and self-administration toggles across the 2x2 policy matrix", async () => {
            const cases = [
                {
                    allowSameLevelManage: false,
                    allowSelfManage: false,
                    expectSameTierCreate: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfAddLower: "Can't add yourself to a group.",
                    expectPeerAddSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfRemoveSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfUpdateJoinedSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfUpdateJoinedLower: "Can't update a group you are a part of.",
                    expectPeerUpdateSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfRemoveJoinedSame: "higher than or equal to yours.",
                    expectSelfRemoveJoinedLower: "Can't remove a group you are a part of.",
                    expectSelfRemoveAll: "higher than or equal to your own."
                },
                {
                    allowSameLevelManage: true,
                    allowSelfManage: false,
                    expectSameTierCreate: "Added group **co\\_admins**",
                    expectSelfAddLower: "Can't add yourself to a group.",
                    expectPeerAddSame: "Added user peer",
                    expectSelfRemoveSame: "Can't remove yourself from a group.",
                    expectSelfUpdateJoinedSame: "Can't update a group you are a part of.",
                    expectSelfUpdateJoinedLower: "Can't update a group you are a part of.",
                    expectPeerUpdateSame: "Updated group **co\\_admins**",
                    expectSelfRemoveJoinedSame: "Can't remove a group you are a part of.",
                    expectSelfRemoveJoinedLower: "Can't remove a group you are a part of.",
                    expectSelfRemoveAll: "Can't remove your own permissions."
                },
                {
                    allowSameLevelManage: false,
                    allowSelfManage: true,
                    expectSameTierCreate: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfAddLower: "Added user admin",
                    expectPeerAddSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfRemoveSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfUpdateJoinedSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfUpdateJoinedLower: "Updated group **joined\\_mods**",
                    expectPeerUpdateSame: "higher than or equal to your own. (**8** \\<= **8**)",
                    expectSelfRemoveJoinedSame: "higher than or equal to yours.",
                    expectSelfRemoveJoinedLower: "Removed group **renamed\\_mods**",
                    expectSelfRemoveAll: "higher than or equal to your own."
                },
                {
                    allowSameLevelManage: true,
                    allowSelfManage: true,
                    expectSameTierCreate: "Added group **co\\_admins**",
                    expectSelfAddLower: "Added user admin",
                    expectPeerAddSame: "Added user peer",
                    expectSelfRemoveSame: "Removed user admin",
                    expectSelfUpdateJoinedSame: "Updated group **admins**",
                    expectSelfUpdateJoinedLower: "Updated group **joined\\_mods**",
                    expectPeerUpdateSame: "Updated group **co\\_admins**",
                    expectSelfRemoveJoinedSame: "Removed group **joined\\_same**",
                    expectSelfRemoveJoinedLower: "Removed group **renamed\\_mods**",
                    expectSelfRemoveAll: "Removed admin's (`admin-user`) permissions."
                }
            ];

            for (const cfg of cases) {
                const matrixRuntime = await createCommandRuntime({
                    loadVMs: false,
                    config: {
                        perm: {
                            allowSameLevelManage: cfg.allowSameLevelManage,
                            allowSelfManage: cfg.allowSelfManage
                        }
                    }
                });

                try {
                    await addAdmin(matrixRuntime);
                    const matrixCmd = getCommand(matrixRuntime, "perm");
                    await matrixRuntime.client.permManager.addGroup("mods", 5, true);
                    const joinedMods = await matrixRuntime.client.permManager.addGroup("joined_mods", 5, true);
                    await matrixRuntime.client.permManager.add(joinedMods, "admin-user", true);
                    const bosses = await matrixRuntime.client.permManager.addGroup("bosses", 9, true);
                    await matrixRuntime.client.permManager.add(bosses, "boss-user", true);

                    matrixRuntime.client.findUsers = async query => [
                        {
                            id: query === "admin" ? "admin-user" : `${query}-id`,
                            user: {
                                id: query === "admin" ? "admin-user" : `${query}-id`,
                                username: query
                            }
                        }
                    ];

                    const actorMsg = createCommandMessage("%perm", {
                        author: {
                            id: "admin-user",
                            username: "admin"
                        }
                    });
                    const exec = args => renderCommandContent(matrixRuntime, matrixCmd, args, { msg: actorMsg });

                    expect(await exec("add_group co_admins 8")).toContain(cfg.expectSameTierCreate);
                    expect(await exec("add mods admin")).toContain(cfg.expectSelfAddLower);
                    expect(await exec("update_group joined_mods renamed_mods unchanged")).toContain(
                        cfg.expectSelfUpdateJoinedLower
                    );
                    expect(
                        await exec(`remove_group ${cfg.allowSelfManage ? "renamed_mods" : "joined_mods"}`)
                    ).toContain(cfg.expectSelfRemoveJoinedLower);

                    if (cfg.allowSameLevelManage) {
                        expect(await exec("add co_admins peer")).toContain(cfg.expectPeerAddSame);
                        expect(await exec("update_group co_admins peer_admins unchanged")).toContain(
                            cfg.expectPeerUpdateSame
                        );
                        expect(await exec("update_group mods unchanged 8")).toContain("Updated group **mods**");
                        expect(await exec("update_group mods unchanged 5")).toContain("Updated group **mods**");
                        expect(await exec("add_group too_high 9")).toContain("higher than your own. (**8** \\< **9**)");
                    } else {
                        expect(await exec("add admins peer")).toContain(cfg.expectPeerAddSame);
                        expect(await exec("update_group admins peer_admins unchanged")).toContain(
                            cfg.expectSelfUpdateJoinedSame
                        );
                    }

                    if (cfg.allowSameLevelManage && cfg.allowSelfManage) {
                        expect(await exec("remove mods admin --skip")).toContain("Removed user admin");
                        expect(await exec("add peer_admins admin")).toContain("Added user admin");
                        expect(await exec("remove peer_admins admin --skip")).toContain(cfg.expectSelfRemoveSame);
                        expect(await exec("update_group admins lead_admins unchanged")).toContain(
                            cfg.expectSelfUpdateJoinedSame
                        );
                        expect(await exec("add_group joined_same 8")).toContain("Added group **joined\\_same**");
                        expect(await exec("add joined_same admin")).toContain("Added user admin");
                        expect(await exec("remove_group joined_same")).toContain(cfg.expectSelfRemoveJoinedSame);
                        expect(await exec("remove_group peer_admins")).toContain("Removed group **peer\\_admins**");
                        expect(await exec("remove_all admin")).toContain(cfg.expectSelfRemoveAll);
                    } else {
                        expect(await exec("remove mods admin --skip")).toContain(
                            cfg.allowSelfManage ? "Removed user admin" : "Can't remove yourself from a group."
                        );
                        expect(await exec("remove admins admin --skip")).toContain(cfg.expectSelfRemoveSame);
                        expect(await exec("remove_group admins")).toContain(cfg.expectSelfRemoveJoinedSame);

                        if (cfg.allowSameLevelManage) {
                            expect(await exec("add peer_admins admin")).toContain("Can't add yourself to a group.");
                            expect(await exec("update_group admins peer_admins unchanged")).toContain(
                                cfg.expectSelfUpdateJoinedSame
                            );
                            expect(await exec("remove_group peer_admins")).toContain("Removed group **peer\\_admins**");
                        }

                        expect(await exec("remove_all admin")).toContain(cfg.expectSelfRemoveAll);
                    }
                } finally {
                    await cleanupRuntime(matrixRuntime);
                }
            }
        });
    });
});
