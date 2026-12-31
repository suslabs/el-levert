import CommandContext from "../../../structures/command/context/CommandContext.js";
import SnoozePrompt from "../../../structures/views/SnoozePrompt.js";

import { getClient, getLogger } from "../../../LevertClient.js";

import { fmt } from "../../../structures/text/format.js";

import Util from "../../../util/Util.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import { isErrorCode } from "../../../util/discord/ErrorCodes.js";
import Benchmark from "../../../util/misc/Benchmark.js";
import IntervalLoop from "../../../util/misc/IntervalLoop.js";
import QuotaLimiter from "../../../util/misc/QuotaLimiter.js";

class ReminderDelivery {
    constructor(manager) {
        this.manager = manager;

        this.loop = new IntervalLoop(
            () => this._sendReminders(),
            manager.sendInterval,
            err => getLogger().error("Could not send reminders:", err)
        );

        this.refusals = new QuotaLimiter({
            fallbackDelay: Util.durationMillis.minute,
            maxFallbackDelay: Util.durationMillis.hour,
            sweepInterval: Util.durationMillis.minute,
            autoStart: false
        });
    }

    get running() {
        return this.loop.running;
    }

    start() {
        this.refusals.start();
        this.loop.start();
        getLogger().info("Started reminder loop.");
    }

    async stop() {
        await this.loop.stop();
        this.refusals.destroy();
    }

    async sendReminder(reminder, idx) {
        const release = this.refusals.acquire(reminder.user);

        if (release === null) {
            return;
        }

        let sent = false;

        try {
            const recipient = await getClient().userManager.getUser(reminder.user, {
                searchMembers: false,
                live: true
            });

            if (!(await this.manager.isCurrent(reminder, idx))) {
                return;
            }

            if (recipient === null) {
                await this.manager.completeOccurrence(reminder, idx, null);
                return;
            }

            const at = reminder.getOccurrence(idx),
                next = reminder.getOccurrence(idx + 1);

            const continuation = next === null ? "" : fmt`\nNext occurrence: ${reminder.getTimestamp(next)}.`,
                out = fmt`You set a reminder for ${reminder.format(at)}${continuation}`;

            getLogger().info(`Sending reminder to ${DiscordUtil.formatUser(recipient).render(false)}...`);

            const user = recipient.user,
                prompt = new SnoozePrompt(reminder, user, { at }),
                message = await prompt.send(new CommandContext({ author: user }), out);

            if (message == null) {
                return;
            }

            sent = true;
            await this.manager.completeOccurrence(reminder, idx, {
                messageId: message.id,
                sessionId: prompt.session.id
            });
        } catch (err) {
            if (!sent && isErrorCode("cannotSendToUser", err)) {
                this.refusals.limit(reminder.user);
            }

            throw err;
        } finally {
            release(sent);
        }
    }

    async _sendReminders() {
        const reminders = await this.manager.getPastReminders();

        if (Util.empty(reminders)) {
            return;
        }

        Benchmark.startTiming("send_reminders");

        try {
            getLogger().info(`Sending ${reminders.length} reminder${Util.s(reminders)}...`);

            const results = await Promise.allSettled(
                reminders.map(entry => this.sendReminder(entry.reminder, entry.idx))
            );

            for (const result of results) {
                if (result.status === "rejected") {
                    getLogger().error("Could not send reminder:", result.reason);
                }
            }
        } finally {
            const elapsed = Benchmark.stopTiming("send_reminders", false);
            getLogger().info(`Sending reminders took ${Util.formatNumber(elapsed)} ms.`);
        }
    }
}

export default ReminderDelivery;
