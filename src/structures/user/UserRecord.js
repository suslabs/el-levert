import BaseStructure from "../BaseStructure.js";

import UserMatchSources from "./UserMatchSources.js";

class UserRecord extends BaseStructure {
    static defaultValues = {
        id: "",
        username: "",
        globalName: null,
        bot: false,
        firstSeen: 0,
        lastSeen: 0,
        updatedAt: 0,
        source: UserMatchSources.stored,
        user: null,
        member: null,
        nickname: null
    };

    static dataProps = ["id", "username", "globalName", "bot", "firstSeen", "lastSeen", "updatedAt"];

    static fromUser(user, member = null, now = Date.now()) {
        const { id, username, globalName, bot } = user;

        return new this({
            id,
            username,
            globalName,
            bot,
            firstSeen: now,
            lastSeen: now,
            updatedAt: now,
            source: member === null ? UserMatchSources.user : UserMatchSources.member,
            user,
            member,
            nickname: member?.nickname ?? null
        });
    }

    static nameKey(name) {
        return name?.normalize("NFC").toLowerCase() ?? null;
    }
}

export default UserRecord;
