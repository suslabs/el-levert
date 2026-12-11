import { getClient, getConfig, getEmoji } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

class ReminderCommand {
    static minInterval = Util.durationMillis.minute;

    static sourceLabels = Object.freeze({
        fromReply: "from replied message"
    });

    static info = {
        name: "reminder",
        aliases: ["r"],
        args: "<subcommand> [args]",
        description: "Manage personal reminders. Set timed notifications to be delivered to you in Discord.",
        usage: "- <subcommand>: Reminder management operation to execute.",
        subcommands: ["add", "edit", "list", "remove", "remove_all", "snooze"]
    };

    load() {
        return getConfig().enableReminders;
    }

    handler(ctx) {
        return fmt(true)`${configEmoji("info")} ${this.formatSubcmdHelp(ctx.perm)}`;
    }

    checkInterval(interval) {
        if (typeof interval !== "number" || interval >= ReminderCommand.minInterval) {
            return null;
        }

        const minInterval = Util.duration(ReminderCommand.minInterval, { format: true });
        return `${getEmoji("warn")} Repeat interval must be at least ${minInterval}.`;
    }

    resolveMessage(ctx, message) {
        if (!Util.empty(message) || ctx.replyMsg === null) {
            return { message, fromReply: false };
        }

        const replyContent = ctx.replyMsg.content ?? "",
            jumpUrl =
                ctx.replyMsg.url ??
                DiscordUtil.getMessageUrl(ctx.replyMsg.guildId ?? "@me", ctx.replyMsg.channelId, ctx.replyMsg.id);

        if (Util.empty(replyContent)) {
            return { message: jumpUrl, fromReply: true };
        }

        const maxContentLen = getClient().reminderManager.maxMsgLength - jumpUrl.length - 1,
            trimmed = Util.trimString(replyContent, maxContentLen, 1, { tight: true });

        return {
            message: Util.empty(trimmed) ? jumpUrl : `${trimmed} ${jumpUrl}`,
            fromReply: true
        };
    }

    formatReminderReply(reminder, parsed, options) {
        options = ObjectUtil.guaranteeObject(options);

        const fromReply = options.fromReply ?? false;

        const format = reminder.format(),
            when = reminder.isRecurring && parsed.date <= Date.now() ? "shortly and then on" : "on",
            suffix = fromReply ? ` ${ReminderCommand.sourceLabels.fromReply}` : "";

        return fmt(true)`${configEmoji("info")} You will be reminded${suffix} ${when} ${format}`;
    }
}

export default ReminderCommand;
