import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime();
    const guild = { id: "guild-1", members: { cache: new Map() } };
    const user = runtime.client.client.users.cache.get("user-1");
    user.username = "owner";
    guild.members.cache.set(user.id, { id: user.id, user, guild, nickname: "nick" });
    runtime.client.client.guilds.cache.set(guild.id, guild);

    msg = createCommandMessage("%tag owner", {
        guild: {
            id: "guild-1"
        }
    });
    await addTag(runtime, "alpha", "body", "user-1");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag owner command", () => {
    test("resolves tag ownership through the real tag structure", async () => {
        const command = getCommand(runtime, "tag"),
            res = await renderCommandContent(runtime, command, "owner alpha", { msg });

        expect(res).toContain("Tag **alpha** is owned by `owner` (also known as **nick**).");
    });

    test("resolves tag ownership in DMs without a guild", async () => {
        const command = getCommand(runtime, "tag"),
            dmMsg = {
                ...msg,
                guild: null,
                guildId: null,
                member: null,
                channel: {
                    ...msg.channel,
                    guild: null
                }
            },
            res = await renderCommandContent(runtime, command, "owner alpha", { msg: dmMsg });

        expect(res).toContain("Tag **alpha** is owned by `owner`");
    });
});
