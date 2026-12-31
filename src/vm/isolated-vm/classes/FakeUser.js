class FakeUser {
    constructor(record) {
        const { id, username, globalName, bot, nickname, user, member } = record;

        this.fixedUser = {
            id,
            userId: id,
            username,
            globalName,
            bot,
            nickname,
            displayName: member?.displayName ?? nickname ?? globalName ?? username
        };

        if (user !== null) {
            Object.assign(this.fixedUser, {
                system: user.system,
                flags: user.flags?.bitfield ?? null,
                discriminator: user.discriminator,
                avatar: user.avatar,
                banner: user.banner,
                accentColor: user.accentColor,
                createdTimestamp: user.createdTimestamp,
                defaultAvatarURL: user.defaultAvatarURL,
                hexAccentColor: user.hexAccentColor,
                tag: user.tag,
                avatarURL: user.avatarURL(),
                displayAvatarURL: user.displayAvatarURL(),
                bannerURL: user.bannerURL()
            });
        }

        if (member !== null) {
            Object.assign(this.fixedUser, {
                guildId: member.guild.id,
                joinedTimestamp: member.joinedTimestamp,
                premiumSinceTimestamp: member.premiumSinceTimestamp,
                pending: member.pending,
                communicationDisabledUntilTimestamp: member.communicationDisabledUntilTimestamp,
                roles: member._roles
            });
        }
    }
}

export default FakeUser;
