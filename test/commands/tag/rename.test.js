import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    executeCommand,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime();
    msg = createCommandMessage("%tag rename");
    await addTag(runtime, "alpha", "body", msg.author.id);
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag rename command", () => {
    test("renames tags through the real tag manager", async () => {
        const command = getCommand(runtime, "tag");

        await expect(renderCommandContent(runtime, command, "rename alpha beta", { msg })).resolves.toContain(
            "Renamed tag"
        );
        expect(await runtime.client.tagManager.fetch("alpha")).toBeNull();
        expect(await runtime.client.tagManager.fetch("beta")).not.toBeNull();
    });

    test("propagates renames to direct and pipeline aliases, adjusts quota, and records accurate revisions", async () => {
        const command = getCommand(runtime, "tag"),
            manager = runtime.client.tagManager;

        await addTag(runtime, "echo_tag", "hi", msg.author.id);
        await executeCommand(command, "alias e1 echo_tag", { msg });
        await executeCommand(command, "alias s stream", { msg });
        await executeCommand(command, "alias shout s echo_tag $ | upper", { msg });
        await executeCommand(command, 'alias literal stream echo "echo_tag | upper"', { msg });
        await executeCommand(command, "alias dyn stream $echo_tag | upper", { msg });
        await executeCommand(command, "alias broken stream echo_tag > > upper", { msg });

        const beforeQuota = await manager.tag_db.quotaFetch(msg.author.id),
            beforeEcho = await manager.fetch("echo_tag"),
            beforeShout = await manager.fetch("shout");

        await expect(
            renderCommandContent(runtime, command, "rename echo_tag echo_renamed", { msg })
        ).resolves.toContain("Renamed tag");

        const afterEcho = await manager.fetch("echo_renamed"),
            afterE1 = await manager.fetch("e1"),
            afterShout = await manager.fetch("shout"),
            afterLiteral = await manager.fetch("literal"),
            afterDyn = await manager.fetch("dyn"),
            afterBroken = await manager.fetch("broken"),
            afterQuota = await manager.tag_db.quotaFetch(msg.author.id);

        expect(afterE1.aliasName).toBe("echo_renamed");
        expect(afterShout.args).toBe("echo_renamed $ | upper");
        expect(afterShout.aliasName).toBe("s");
        expect(afterLiteral.args).toBe('echo "echo_tag | upper"');
        expect(afterDyn.args).toBe("$echo_tag | upper");
        expect(afterBroken.args).toBe("echo_tag > > upper");

        const expectedDelta =
            afterEcho.getSize() - beforeEcho.getSize() + (afterShout.getSize() - beforeShout.getSize());
        expect(afterQuota.quota - beforeQuota.quota).toBeCloseTo(expectedDelta, 10);

        const shoutRevs = (await manager.audit({ name: "shout" })).items,
            shoutDetail = await manager.auditDetail(shoutRevs[0].id, "shout");

        expect(Object.keys(shoutDetail.diff)).toContain("args");
        expect(Object.keys(shoutDetail.diff)).not.toContain("aliasName");
        expect(shoutDetail.after.aliasName).toBe("s");

        const e1Revs = (await manager.audit({ name: "e1" })).items,
            e1Detail = await manager.auditDetail(e1Revs[0].id, "e1");

        expect(Object.keys(e1Detail.diff)).toContain("aliasName");
    });

    test("rewrites self-referencing pipeline alias args and rolls back when rewritten alias exceeds maxTagSize", async () => {
        const command = getCommand(runtime, "tag"),
            manager = runtime.client.tagManager;

        await executeCommand(command, "alias selfp stream selfp | upper", { msg });
        await expect(renderCommandContent(runtime, command, "rename selfp selfp2", { msg })).resolves.toContain(
            "Renamed tag"
        );
        expect((await manager.fetch("selfp2")).args).toBe("selfp2 | upper");

        await addTag(runtime, "a", "x", msg.author.id);
        await executeCommand(command, "alias p stream a | upper", { msg });

        const oldLimit = manager.maxTagSize.text;
        manager.maxTagSize.text = (await manager.fetch("p")).getSize() + 0.001;

        try {
            await expect(
                renderCommandContent(runtime, command, "rename a much_longer_name", { msg })
            ).resolves.toContain("at most");
            expect(await manager.fetch("a")).not.toBeNull();
            expect(await manager.fetch("much_longer_name")).toBeNull();
            expect((await manager.fetch("p")).args).toBe("a | upper");
        } finally {
            manager.maxTagSize.text = oldLimit;
        }
    });
});
