import { expect, test } from "vitest";

import UserRecord from "../../../src/structures/user/UserRecord.js";
import UserMatchSources from "../../../src/structures/user/UserMatchSources.js";

test("snapshots native identity without persisting Discord objects or membership data", () => {
    const user = { id: "123", username: "alice", globalName: "Alice", bot: false, client: {} };
    const member = { user, nickname: "A" };
    const record = UserRecord.fromUser(user, member, 42);

    user.username = "renamed";
    member.nickname = null;
    expect(record.user).toBe(user);
    expect(record.member).toBe(member);
    expect(record.nickname).toBe("A");
    expect(record.source).toBe(UserMatchSources.member);
    expect(record.getData()).toEqual({
        id: "123",
        username: "alice",
        globalName: "Alice",
        bot: false,
        firstSeen: 42,
        lastSeen: 42,
        updatedAt: 42
    });

    const pending = record.clone({ source: UserMatchSources.pending });
    expect(pending.getData()).toEqual(record.getData());
    expect(pending.user).toBeNull();
    expect(pending.member).toBeNull();
    expect(pending.nickname).toBeNull();
    expect(pending.source).toBe(UserMatchSources.pending);
    expect(UserRecord.fromUser(user).source).toBe(UserMatchSources.user);
    expect(user).not.toHaveProperty("user");
});
