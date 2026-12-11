import { describe, expect, test } from "vitest";

import Group from "../../../src/structures/permission/Group.js";
import User from "../../../src/structures/permission/User.js";

describe("Group", () => {
    test("filters users by group and formats output", () => {
        const group = new Group({ name: "mods*", level: 5 });
        const matchingUser = new User({ user: "100", group: "mods*", username: "Alex" });
        const otherUser = new User({ user: "200", group: "other", username: "Blake" });

        expect(Group.from(group)).toBe(group);
        expect(Group.from(null, true)).toBe(null);

        group.setUsers([matchingUser, otherUser]);

        expect(group.users).toEqual([matchingUser]);
        expect(group.format(true).render(false)).toBe('Group "mods*" - Level 5');
        expect(group.formatUsers(true).render(false)).toContain("\n    1. Alex (100)");
        expect(group.formatUsers(false).render(true)).toContain("**mods\\***");
    });
});
