import { describe, expect, test, vi } from "vitest";

import ComponentSession from "../../../../src/structures/interaction/ComponentSession.js";
import ListDetail from "../../../../src/structures/interaction/components/ListDetail.js";
import Picker from "../../../../src/structures/interaction/components/Picker.js";

import Util from "../../../../src/util/Util.js";

function createInteractionCtx(component, customId, overrides = {}) {
    return {
        isAuthor: true,
        interactionContext: {
            session: component.session,
            componentId: ComponentSession.parseCustomId(customId),
            interaction: { customId, isModalSubmit: () => false }
        },
        ...overrides
    };
}

describe("Picker and ListDetail components", () => {
    test("Picker uses one-based labels and keeps duplicate values as separate choices", async () => {
        const session = new ComponentSession({ author: { id: "author" } });
        const onPick = vi.fn();
        const picker = new Picker(onPick, { session });

        const { rows, activate } = picker.prepareRows(session, ["same", "same", "c", "d", "e", "f"]);
        activate();

        const [first, second] = rows.map(row => row.toJSON().components);

        expect(first.map(button => button.label)).toEqual(["1", "2", "3", "4", "5"]);
        expect(second.map(button => button.label)).toEqual(["6"]);

        const [one, two] = first;
        expect(one.custom_id).not.toBe(two.custom_id);

        const ctx = createInteractionCtx(picker, two.custom_id);
        await expect(picker.handleInteraction(ctx)).resolves.toBe(true);
        expect(onPick).toHaveBeenCalledWith(ctx, "same");
    });

    test("Picker ignores old option buttons after the choices change", async () => {
        const session = new ComponentSession({ author: { id: "author" } });
        const onPick = vi.fn();
        const picker = new Picker(onPick, { session });

        const previous = picker.prepareRows(session, ["old"]);
        previous.activate();

        const oldId = Util.first(Util.first(previous.rows).toJSON().components).custom_id;
        const next = picker.prepareRows(session, ["new"]);

        const ctx = createInteractionCtx(picker, oldId, { deferUpdate: vi.fn() });

        await picker.handleInteraction(ctx);
        expect(onPick).toHaveBeenCalledWith(ctx, "old");
        onPick.mockClear();

        next.activate();
        await expect(picker.handleInteraction(ctx)).resolves.toBe(true);
        expect(ctx.deferUpdate).toHaveBeenCalledOnce();
        expect(onPick).not.toHaveBeenCalled();
    });

    test("Picker enforces the Discord button limit and accepts an empty list", () => {
        const session = new ComponentSession({ author: { id: "author" } });
        const picker = new Picker(vi.fn(), { session });

        expect(picker.prepareRows(session, []).rows).toEqual([]);

        const items = Array.from({ length: Picker.maxOptions + 1 }, (_, i) => i);
        expect(() => picker.prepareRows(session, items)).toThrow("at most");
    });

    test("ListDetail supports custom backLabel and defaults to Back", async () => {
        const session = new ComponentSession({ author: { id: "author" } });

        const customList = new ListDetail({
            items: ["alpha"],
            renderItem: item => ({ content: `Item ${item}` }),
            backLabel: "Return to list",
            session
        });
        customList.paginator.session = session;

        const customBuilt = customList.picker.prepareRows(session, ["alpha"]);
        customBuilt.activate();

        const customUpdate = vi.fn();
        const customId = Util.first(Util.first(customBuilt.rows).toJSON().components).custom_id;
        await customList.handleInteraction(createInteractionCtx(customList, customId, { update: customUpdate }));

        expect(Util.first(Util.first(customUpdate.mock.calls[0][0].components).toJSON().components).label).toBe(
            "Return to list"
        );

        const defaultList = new ListDetail({
            items: ["beta"],
            renderItem: item => ({ content: `Item ${item}` }),
            session
        });
        defaultList.paginator.session = session;

        const defaultBuilt = defaultList.picker.prepareRows(session, ["beta"]);
        defaultBuilt.activate();

        const defaultUpdate = vi.fn();
        const defaultId = Util.first(Util.first(defaultBuilt.rows).toJSON().components).custom_id;
        await defaultList.handleInteraction(createInteractionCtx(defaultList, defaultId, { update: defaultUpdate }));

        expect(Util.first(Util.first(defaultUpdate.mock.calls[0][0].components).toJSON().components).label).toBe(
            "Back"
        );
    });
});
