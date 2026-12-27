import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonStyle } from "discord.js";

import ListDetail from "./ListDetail.js";
import ReplyView from "./ReplyView.js";
import Paginator from "../components/Paginator.js";
import ReminderPicker from "../components/ReminderPicker.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

import ReminderError from "../../errors/ReminderError.js";

class ReminderListView extends ListDetail {
    static actionPrefix = "reminder-action";
    static routePrefixes = new Set([...ListDetail.routePrefixes, ReminderListView.actionPrefix]);

    static createDetail(parent, user, item) {
        const spec = {
            render: entries => ReminderCommandUtil.formatDetail(Util.first(entries), user, false, Date.now())
        };

        return new ReminderListView(parent, user, [item], spec, { standalone: true });
    }

    constructor(parent, user, items, spec, options) {
        options = ObjectUtil.guaranteeObject(options);

        const deleted = options.deleted ?? false,
            standalone = options.standalone ?? false;

        const ids = items.map(item => item.id),
            fetch = request => ReminderListView._fetch(user, ids, deleted, request);

        super({
            ...spec,
            fetch,
            interactionMode: InteractionModes.authorOnly,
            createPicker: onPick => new ReminderPicker(onPick)
        });

        this.parent = parent;
        this.user = user;
        this.deleted = deleted;
        this.standalone = standalone;

        this.order = null;
        this._selection = null;
        this._revision = 0;
        this._dispatch = null;
    }

    async sendDetail(ctx, item) {
        this._selection = item;
        this._revision++;

        const body = ReminderCommandUtil.formatDetail(item, this.user, this.deleted, Date.now());
        return await this.publish(ctx, () => ReplyView.compose(body, ...this._detailRows()), this._sendOptions());
    }

    async send(ctx, options) {
        return await super.send(ctx, { ...options, ...this._sendOptions(options) });
    }

    async showItem(ctx, item) {
        if (!this._isCurrent()) {
            return await this._expire(ctx);
        }

        const detail = await this._readItem(item);

        const revision = this._revision + 1,
            body = ReminderCommandUtil.formatDetail(detail, this.user, this.deleted, Date.now());

        await this.update(ctx, body, ...this._detailRows(detail, revision));
        this._selection = detail;
        this._revision = revision;
        this.picker.clearChoices();

        return true;
    }

    async handleInteraction(ctx) {
        if (!this._isCurrent()) {
            return await this._expire(ctx);
        }

        const interaction = ctx.interactionContext,
            { prefix, action } = interaction.componentId;

        if (prefix === ReminderListView.actionPrefix) {
            return await interaction.runAction(() => this._handleAction(ctx));
        }

        if (this._selection !== null && prefix === Paginator.customIdPrefix) {
            await ctx.deferUpdate();
            return true;
        }

        const handled = await super.handleInteraction(ctx);

        const back = prefix === ListDetail.customIdPrefix && action === ListDetail.backAction,
            page = prefix === Paginator.customIdPrefix && action !== "jump";

        if (handled && (back || page)) {
            this._selection = null;
            this._revision++;
        }

        if (handled && this.paginator.totalCount === 0 && !this.standalone) {
            this.closeSession();
        }

        return handled;
    }

    targets(ctx, indices, deleted) {
        const selected = this._selection,
            validSelection = selected !== null && Util.single(indices) && Util.first(indices) === selected.number;

        if (
            this._dispatch !== ctx.interactionContext ||
            deleted !== this.deleted ||
            !validSelection ||
            !this._isCurrent()
        ) {
            throw new ReminderError("Reminder changed", Util.first(indices));
        }

        const target = { idx: selected.number - 1, id: selected.id };

        if (!deleted) {
            target.expected = selected.reminder;
        }

        return [target];
    }

    async committed(ctx, body) {
        if (this._dispatch !== ctx.interactionContext || this.session === null) {
            return;
        }

        const session = this.session;

        this._revision++;
        this._selection = null;
        this.picker.clearChoices();

        try {
            const controls = this.standalone ? [] : [this._backRow()],
                data = ReplyView.clear(body, ...controls),
                payload = await getClient().replyDelivery.renderer.prepare(data, { session });

            await session.edit(payload);

            if (this.standalone) {
                this.closeSession();
            }
        } catch (err) {
            this.closeSession();
            getLogger().debug("Could not update reminder detail:", err);
        }
    }

    static _modalActions = new Set(["edit", "snooze", "restore-at"]);

    static async _fetch(user, ids, deleted, request) {
        const manager = getClient().reminderManager,
            now = Date.now();

        if (deleted && manager.restoreLimit === 0) {
            return { items: [], totalCount: 0 };
        }

        const rows = deleted
            ? await manager.listDeleted(user)
            : (await manager.list({ user, now }, { all: true })).items;

        if (Util.empty(rows)) {
            return { items: [], totalCount: 0 };
        }

        const byId = new Map(rows.map(row => [row.id, row]));

        const { offset, limit } = request,
            items = ids.slice(offset, offset + limit).map((id, i) => {
                const number = offset + i + 1,
                    row = byId.get(id);

                if (typeof row === "undefined") {
                    return { id, number, reminder: null };
                }

                return ReminderCommandUtil.createListEntry(row, number, now, deleted);
            });

        return { items, totalCount: ids.length };
    }

    _isCurrent() {
        const parent = getClient().commandManager.searchCommands("reminder");
        return parent === this.parent && (this.standalone || parent.ownsList(this.user, this.order, this.deleted));
    }

    _expiredText() {
        const action = this.deleted ? "list deleted" : "list",
            cmd = code(`${this.parent.prefix}r ${action}`);
        return fmt`${configEmoji("warn")} This reminder view expired. Run ${cmd} again.`;
    }

    async _expire(ctx) {
        await this.destroy();
        await ctx.reply(this._expiredText(), { ephemeral: true });
        return true;
    }

    _sendOptions(options) {
        return {
            sessionOptions: {
                ...options?.sessionOptions,
                onDestroy: async session => {
                    if (session.message !== null) {
                        const payload = await getClient().replyDelivery.renderer.prepare({
                            content: this._expiredText(),
                            components: []
                        });
                        await session.edit(payload);
                    }
                }
            }
        };
    }

    async _readItem(item) {
        if (this.deleted) {
            const manager = getClient().reminderManager;

            if (manager.restoreLimit === 0) {
                return { ...item, reminder: null };
            }

            const entries = await manager.listDeleted(this.user),
                entry = entries.find(entry => entry.id === item.id);

            if (typeof entry !== "undefined") {
                return ReminderCommandUtil.createListEntry(entry, item.number, Date.now(), true);
            }
        } else {
            const now = Date.now();

            try {
                const reminder = await getClient().reminderManager.info(
                    this.user,
                    { idx: item.number - 1, id: item.id },
                    now
                );

                return ReminderCommandUtil.createListEntry(reminder, item.number, now);
            } catch (err) {
                if (err.name !== "ReminderError") {
                    throw err;
                }
            }
        }

        return { ...item, reminder: null };
    }

    _detailRows(item = this._selection, revision = this._revision) {
        const rows = this.standalone ? [] : [this._backRow()];

        if (item.reminder === null) {
            return rows;
        }

        const button = (action, label, style) =>
            new ButtonComponent({
                id: ComponentSession.createCustomId(ReminderListView.actionPrefix, action, this.session.id, {
                    revision
                }),
                label,
                style
            });

        let buttons;

        if (!this.deleted) {
            buttons = [button("snooze", "Snooze"), button("edit", "Reschedule", ButtonStyle.Primary)];

            if (item.reminder.isRecurring) {
                buttons.push(button("skip", "Skip next"));
            }

            buttons.push(button("remove", "Delete", ButtonStyle.Danger));
        } else {
            const status = ReminderSchedule.recovery(item.reminder, Date.now()).status;

            switch (status) {
                case ReminderSchedule.recoveryStatus.available:
                    buttons = [button("restore", "Restore", ButtonStyle.Success)];
                    break;
                case ReminderSchedule.recoveryStatus.needsTime:
                    buttons = [button("restore-at", "Reschedule and restore", ButtonStyle.Primary)];
                    break;
                default:
                    return rows;
            }
        }

        return [new ControlRowComponent(buttons), ...rows];
    }

    async _handleAction(ctx) {
        const interaction = ctx.interactionContext,
            { componentId, deferredUpdate } = interaction;

        if (deferredUpdate) {
            return true;
        } else if (!this._isCurrent()) {
            return await this._expire(ctx);
        } else if (this._selection === null || componentId.params.get("revision") !== String(this._revision)) {
            await ctx.reply(fmt`${configEmoji("warn")} This selection changed. Open the reminder again.`, {
                ephemeral: true
            });
            return true;
        }

        const action = componentId.action,
            modal = interaction.interaction.isModalSubmit();

        const isModalAction = ReminderListView._modalActions.has(action);

        if (!modal && isModalAction) {
            await ctx.showModal(this._createModal(action));
            return true;
        }

        if (modal !== isModalAction) {
            return false;
        }

        const number = this._selection.number,
            value = modal ? interaction.interaction.fields.getTextInputValue("value").trim() : "";

        if (modal && Util.empty(value)) {
            await ctx.reply("Enter a schedule or duration.", { ephemeral: true });
            return true;
        }

        let args;

        switch (action) {
            case "edit":
                args = `edit ${number} ${value}`;
                break;
            case "snooze":
                if (IntervalUtil.parse(value) === null) {
                    await ctx.reply("Invalid snooze duration.", { ephemeral: true });
                    return true;
                }

                args = `snooze ${number} ${value}`;
                break;
            case "skip":
            case "remove":
            case "restore":
                args = `${action} ${number}`;
                break;
            case "restore-at":
                if (/["\\\r\n]/.test(value)) {
                    await ctx.reply("Invalid replacement time.", { ephemeral: true });
                    return true;
                }

                args = `restore ${number} --at "${value}"`;
                break;
            default:
                return false;
        }

        this._dispatch = interaction;

        try {
            return await interaction.executeCommand("reminder", args);
        } finally {
            this._dispatch = null;
        }
    }

    _createModal(action) {
        const id = ComponentSession.createCustomId(ReminderListView.actionPrefix, action, this.session.id, {
            revision: this._revision
        });

        const input = new TextInputBuilder()
            .setCustomId("value")
            .setLabel(action === "snooze" ? "Duration (e.g. 10m, 2h)" : "New schedule")
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        let title;

        switch (action) {
            case "snooze":
                title = "Snooze reminder";
                break;
            case "restore-at":
                title = "Reschedule and restore";
                break;
            default:
                title = "Reschedule reminder";
                break;
        }

        return new ModalBuilder()
            .setCustomId(id)
            .setTitle(title)
            .addComponents(new ActionRowBuilder().addComponents(input));
    }
}

export default ReminderListView;
