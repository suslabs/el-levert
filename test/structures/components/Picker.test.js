import { describe, expect, test, vi } from "vitest";

import Picker from "../../../src/structures/components/Picker.js";
import CommandContext from "../../../src/structures/command/context/CommandContext.js";
import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import InteractionContext from "../../../src/structures/interaction/InteractionContext.js";

import Util from "../../../src/util/Util.js";

import { createDiscordInteraction, createDiscordMessage } from "../../helpers/discordStubs.js";

const session = new ComponentSession(new CommandContext({ message: createDiscordMessage("") }), {
    id: "pick-session",
    timeout: 0
});

function buttonsOf(rows) {
    return rows.flatMap(row => Util.first(row.render().components).toJSON().components);
}

function click(id) {
    const interaction = createDiscordInteraction(id);
    const componentId = ComponentSession.parseCustomId(id);
    const interactionContext = new InteractionContext({ interaction, componentId, session });
    return new CommandContext({ interactionContext });
}

describe("Picker", () => {
    test("uses one-based labels and independently identifies duplicate items", async () => {
        const onPick = vi.fn();
        const picker = new Picker(onPick);
        const page = picker.prepareRows(session, ["same", "same", "c", "d", "e", "f"]);
        page.activate();

        const buttons = buttonsOf(page.rows);
        const [first, second] = buttons;

        expect(page.rows).toHaveLength(2);
        expect(buttons.map(button => button.label)).toEqual(["1", "2", "3", "4", "5", "6"]);
        expect(first.custom_id).not.toBe(second.custom_id);

        const ctx = click(second.custom_id);
        await expect(picker.handleInteraction(ctx)).resolves.toBe(true);
        expect(onPick).toHaveBeenCalledWith(ctx, "same");
    });

    test("changes the active choices only when the corresponding frame is committed", async () => {
        const onPick = vi.fn();
        const picker = new Picker(onPick);
        const previous = picker.prepareRows(session, ["old"]);
        previous.activate();

        const next = picker.prepareRows(session, ["new"]);
        const stale = click(Util.first(buttonsOf(previous.rows)).custom_id);

        await expect(picker.handleInteraction(stale)).resolves.toBe(true);
        expect(onPick).toHaveBeenCalledWith(stale, "old");
        onPick.mockClear();

        next.activate();
        await expect(picker.handleInteraction(stale)).resolves.toBe(false);
        expect(stale.interactionContext.interaction.calls).toEqual([["deferUpdate"]]);
        expect(onPick).not.toHaveBeenCalled();
    });

    test("enforces row capacity and renders no rows for an empty selection", () => {
        const picker = new Picker(vi.fn());
        expect(picker.prepareRows(session, []).rows).toEqual([]);

        const items = Array.from({ length: Picker.maxOptions + 1 }, (_, i) => i);
        expect(() => picker.prepareRows(session, items)).toThrow("at most");
    });
});
