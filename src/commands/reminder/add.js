import ReminderCommand from "./reminder.js";
import CommandTextLexer from "../../parsers/command/CommandTextLexer.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";
import { graphemes } from "../../util/misc/stringWidth.js";

const quotes = [...CommandTextLexer.quotes, "`"];

function readInput(input) {
    const lexer = new CommandTextLexer(input, null, quotes);

    try {
        for (const token of lexer) {
            if (token.type === "quoted") {
                if (!lexer.done || token.index === 0) {
                    return null;
                }

                const date = input.slice(0, token.index).trimEnd();
                return { date, message: token.value.value };
            }
        }
    } catch (err) {
        if (err.name !== "ParserError") {
            throw err;
        }

        return null;
    }

    return Util.empty(input) ? null : { date: input };
}

function resolveMessage(reply) {
    const url = reply.url ?? DiscordUtil.getMessageUrl(reply.guildId ?? "@me", reply.channelId, reply.id),
        limit = getClient().reminderManager.maxMsgLength - url.length - 1;

    if (limit <= 0 || !Util.nonemptyString(reply.content)) {
        return url;
    }

    const line = Util.first(reply.content.split(/[\r\n]/, 1));

    let text = "";

    for (const part of graphemes(line.trim())) {
        if (text.length + part.length > limit) {
            break;
        }

        text += part;
    }

    return Util.empty(text) ? url : `${text.trimEnd()} ${url}`;
}

class ReminderAddCommand {
    static info = {
        name: "add",
        aliases: ["set", "create"],
        parent: "reminder",
        subcommand: true,
        args: '<date> ["message"] [--every <interval>]',
        summary: "Schedule a one-time or recurring reminder.",
        description:
            "Use a duration (10m, 2h, 3d), a timestamp or a recurrence. With no start, hourly first fires after one hour. An explicit time such as 4pm every day first fires today if it is still 4pm or earlier.",
        usage: 'Put one quoted message last or reply to a message to use its text and link. Examples: 1h "Take a break", tomorrow at 18:00, every 10d 12:46, 12:46 every 1d, daily at 12:46, at 4pm every day "Task", every 1 month for 1 month, every day until 2027. Use --every, --interval or -e with a date to specify a repeat interval of at least one minute.',
        parser: { requireArgs: true, quotes },
        arguments: [ReminderCommand.everyArg, { name: "input", kind: "rest" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { input, every } = ctx.arg(),
            parsed = readInput(input);

        if (parsed === null) {
            return this.formatUsageReply();
        }

        const { intent, error } = this.parentCmd.parseSchedule(parsed.date, { every });

        if (error) {
            return error;
        } else if (typeof intent.start === "undefined" && typeof intent.interval === "undefined") {
            return this.formatUsageReply();
        }

        const fromReply = typeof parsed.message === "undefined" && ctx.replyMsg !== null,
            message = fromReply ? resolveMessage(ctx.replyMsg) : parsed.message;

        let reminder;

        try {
            reminder = await getClient().reminderManager.add(ctx.author.id, intent, message);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Invalid start time":
                    return fmt`${configEmoji("warn")} Can't add a reminder for a time in the past.`;
                case "Invalid reminder interval":
                    return fmt`${configEmoji("warn")} Invalid recurring interval.`;
                case "Invalid reminder end time":
                    return fmt`${configEmoji("warn")} The repeat end must be on or after the first reminder.`;
                default:
                    return fmt`${configEmoji("warn")} ${err.message}`;
            }
        }

        return ReminderCommandUtil.formatReminderReply(reminder, reminder.nextAt, { fromReply });
    }
}

export default ReminderAddCommand;
