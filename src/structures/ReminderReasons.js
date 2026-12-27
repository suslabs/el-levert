import createEnum from "../util/createEnum.js";

const ReminderReasons = createEnum({
    add: "add",
    edit: "edit",
    remove: "remove",
    removeAll: "remove_all",
    snooze: "snooze",
    skip: "skip",
    restore: "restore",
    delivered: "delivered",
    unavailable: "recipient_unavailable",
    resync: "resync"
});

export default ReminderReasons;
