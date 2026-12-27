import AITool from "../AITool.js";

import AIPhases from "../../../structures/ai/AIPhases.js";

import { getClient, getConfig } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ReminderSchedule from "../../../util/date/ReminderSchedule.js";
import ToolParams from "../../../util/ai/ToolParams.js";

import ReminderError from "../../../errors/ReminderError.js";

class ScheduleReminderTool extends AITool {
    static info = {
        name: "propose_reminder",
        emoji: "⏰",
        phase: AIPhases.calculating,
        description:
            "Propose a personal Discord reminder for the asking user. This does NOT save the reminder directly; it offers a Set reminder button below your answer that only the user can click to confirm.",
        parameters: ToolParams.object(
            {
                when: ToolParams.string('When to remind, e.g. "in 10m", "at 4pm", "tomorrow 9am".'),
                message: ToolParams.string("Optional short single-line reminder message."),
                every: ToolParams.string('Optional repeat interval, e.g. "1 day", "2h". Minimum 1 minute.')
            },
            ["when"]
        )
    };

    static quick = true;

    isAvailable() {
        return getConfig().enableReminders && getClient().reminderManager.enabled;
    }

    getStatus(args) {
        return `Preparing reminder for ${this.formatArg(args.when)}`;
    }

    execute(args, session) {
        const when = this.requireString(args, "when"),
            rawEvery = typeof args.every === "string" ? args.every.trim() : "",
            rawMessage = typeof args.message === "string" ? args.message.trim() : "";

        const hasEvery = !Util.empty(rawEvery),
            intent = ReminderSchedule.parse(when, hasEvery ? { every: rawEvery } : undefined);

        if (intent === null) {
            if (hasEvery) {
                throw new ReminderError("Invalid recurring interval or conflicting schedule options.", when);
            } else {
                throw new ReminderError("Invalid date or conflicting schedule options.", when);
            }
        } else if (typeof intent.interval === "number" && intent.interval < ReminderSchedule.minInterval) {
            const min = Util.duration(ReminderSchedule.minInterval, { format: true });
            throw new ReminderError(`Repeat interval must be at least ${min}.`, rawEvery);
        }

        const schedule = ReminderSchedule.resolve(intent),
            message = Util.empty(rawMessage) ? null : getClient().reminderManager.checkMessage(rawMessage);

        session.proposeReminder({
            intent,
            message,
            nextAt: schedule.nextAt,
            interval: schedule.interval
        });

        return {
            status: "proposed",
            nextAt: new Date(schedule.nextAt).toISOString(),
            interval: schedule.interval,
            message,
            note: "Not saved yet. Tell the user a Set reminder button was offered below your answer."
        };
    }
}

export default ScheduleReminderTool;
