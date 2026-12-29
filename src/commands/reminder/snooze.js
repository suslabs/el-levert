import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

function parseInput(input) {
    const duration = IntervalUtil.parse(input);

    if (duration !== null) {
        return { number: null, duration };
    }

    const [first, rest] = PositionalCommandReader.split(input);

    if (!/^\d+$/.test(first)) {
        return null;
    }

    const number = Util.parseInt(first),
        delay = IntervalUtil.parse(rest);

    return delay === null ? null : { number, duration: delay };
}

class ReminderSnoozeCommand {
    static info = {
        name: "snooze",
        aliases: ["delay"],
        parent: "reminder",
        subcommand: true,
        args: "[index] <duration>",
        summary: "Delay one occurrence of an active or delivered reminder.",
        description:
            "With a number, snooze that active reminder. Otherwise snooze the latest delivered reminder, or the earliest active one if none was delivered.",
        usage: "Use 10 minutes for the last delivery or 2 10m for active reminder 2. Later occurrences stay on their original schedule.",
        parser: { requireArgs: true },
        arguments: [{ name: "input", kind: "rest" }]
    };

    async handler(ctx) {
        const input = ctx.arg("input"),
            parsed = parseInput(input);

        if (parsed === null) {
            return fmt`${configEmoji("warn")} Invalid duration: ${code(input)}.`;
        }

        const user = ctx.author.id,
            { number, duration } = parsed;

        let result;

        try {
            if (number !== null) {
                getClient().reminderManager.checkIndex(number - 1);
            }

            const target = number === null ? null : Util.first(this.parentCmd.resolveTargets(ctx, [number]));
            result = await getClient().reminderManager.snooze(user, target, duration);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "No reminders to snooze":
                    return fmt`${configEmoji("warn")} You don't have any reminders to snooze.`;
                case "Reminder doesn't exist":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} doesn't exist.`;
                case "Reminder changed":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} changed. Open its current details again.`;
                case "Invalid reminder index":
                case "Invalid start time":
                case "Invalid snooze duration":
                    return fmt`${configEmoji("warn")} Invalid duration: ${code(input)}.`;
                default:
                    throw err;
            }
        }

        const reply = ReminderCommandUtil.formatSnoozeReply(result);

        await this.parentCmd.finishAction(ctx, reply);
        return reply;
    }
}

export default ReminderSnoozeCommand;
