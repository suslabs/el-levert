import { once } from "node:events";
import net from "node:net";

import { expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";

test("the VM2 runner receives serializable user fields over its single-argument socket", async () => {
    const runtime = await createRuntime({ loadManagers: false, loadUsers: true, loadVMs: false });
    const TagVM2 = (await import("../../../src/vm/vm2/TagVM2.js")).default;
    const Pool = (await import("../../../src/vm/vm2/process-pool/ProcessPool.js")).default;
    const vm = new TagVM2(true);
    const account = createDiscordUser({ id: "100000000000000022", username: "north" });
    const guild = { id: "guild", members: { cache: new Map() } };
    guild.members.cache.set(account.id, { id: account.id, user: account, nickname: "Ada", guild, _roles: ["mod"] });
    runtime.client.client.guilds.cache.set(guild.id, guild);
    runtime.client.fetchUser = async () => account;

    let server;
    const listen = net.Server.prototype.listen;
    vi.spyOn(net.Server.prototype, "listen").mockImplementationOnce(function () {
        server = this;
        return listen.call(this, 0, "127.0.0.1");
    });

    try {
        await import("../../../src/vm/vm2/runner/ScriptRunner.js");
        if (!server.listening) {
            await once(server, "listening");
        }

        vm.procPool = new Pool({ time: 5000 });
        vm.procPool.childProcess = { socket: { host: "127.0.0.1", port: server.address().port } };
        const output = await vm.runScript("return (await findUsers('north'))[0]", {});
        const record = JSON.parse(output);
        expect(record).toMatchObject({
            id: account.id,
            user: { username: "north" },
            nickname: "Ada",
            guildId: "guild",
            roles: ["mod"]
        });
        expect(record).not.toHaveProperty("source");
        expect(record).not.toHaveProperty("member");
        expect(record).not.toHaveProperty("lastSeen");
        guild.members.cache.clear();
        runtime.client.userManager.observe(account);
        expect(await vm.runScript("return (await findUsers('north')).length", {})).toBe("0");
        const byId = await vm.runScript(`return (await findUsers('${account.id}'))[0]`, {});
        expect(JSON.parse(byId).username).toBe("north");
    } finally {
        server?.close();
        await cleanupRuntime(runtime);
    }
});
