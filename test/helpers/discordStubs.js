function defaultReplyValue(data, id = "reply-1") {
    const content = typeof data === "string" ? data : (data?.content ?? "");

    return Promise.resolve({
        id,
        content,
        embeds: data?.embeds ?? [],
        files: data?.files ?? [],
        components: data?.components ?? [],
        edit: async next => defaultReplyValue({ ...data, ...next }, id),
        delete: async () => undefined
    });
}

function createDiscordUser(overrides = {}) {
    const id = overrides.id ?? "user-1",
        username = overrides.username ?? "alex";

    return {
        id,
        username,
        bot: false,
        system: false,
        flags: {
            bitfield: 0
        },
        discriminator: "0001",
        avatar: null,
        banner: null,
        accentColor: null,
        createdTimestamp: Date.now(),
        defaultAvatarURL: "",
        hexAccentColor: null,
        tag: `${username}#0001`,
        globalName: username,
        avatarURL: () => "",
        displayAvatarURL: () => "",
        bannerURL: () => "",
        send: async data => defaultReplyValue(data),
        ...overrides
    };
}

function createDiscordChannel(overrides = {}) {
    return {
        id: "channel-1",
        name: "general",
        type: 0,
        flags: {
            bitfield: 0
        },
        messages: {
            cache: {
                last: () => [{ id: "current" }, { id: "previous" }]
            }
        },
        isTextBased: () => false,
        isDMBased: () => false,
        sendTyping: async () => undefined,
        send: async data => defaultReplyValue(data),
        ...overrides
    };
}

function createDiscordMember(user, overrides = {}) {
    user = user ?? createDiscordUser();

    const guildId = overrides.guildId ?? overrides.guild?.id ?? null;

    return {
        user,
        guildId,
        guild: guildId != null ? { id: guildId } : null,
        displayName: overrides.displayName ?? user.globalName ?? user.username,
        nickname: overrides.nickname ?? null,
        joinedTimestamp: overrides.joinedTimestamp ?? Date.now(),
        premiumSinceTimestamp: overrides.premiumSinceTimestamp ?? null,
        pending: false,
        communicationDisabledUntilTimestamp: null,
        _roles: overrides.roles ?? overrides._roles ?? [],
        ...overrides
    };
}

function createDiscordMessage(content, overrides = {}) {
    const guildId = overrides.guildId ?? "guild-1",
        guild = overrides.guild ?? (guildId != null ? { id: guildId, name: "Test Guild" } : null),
        channel = overrides.channel ?? createDiscordChannel({ guild }),
        author = overrides.author ?? createDiscordUser(),
        member = overrides.member ?? (guildId != null ? createDiscordMember(author, { guildId }) : null);

    return {
        id: "msg-1",
        content,
        channelId: channel.id,
        guildId,
        member,
        guild,
        createdTimestamp: Date.now(),
        editedTimestamp: null,
        type: 0,
        system: false,
        pinned: false,
        tts: false,
        nonce: null,
        embeds: [],
        components: [],
        attachments: new Map(),
        stickers: new Map(),
        mentions: {
            everyone: false,
            users: new Map(),
            roles: new Map(),
            crosspostedChannels: new Map(),
            repliedUser: null,
            members: new Map(),
            channels: new Map()
        },
        position: 0,
        roleSubscriptionData: null,
        webhookId: null,
        groupActivityApplicationId: null,
        applicationId: null,
        activity: null,
        flags: {
            bitfield: 0
        },
        reference: null,
        interaction: null,
        author,
        channel,
        reply: async data => defaultReplyValue(data),
        edit: async data => defaultReplyValue(data),
        react: async () => undefined,
        delete: async () => undefined,
        ...overrides
    };
}

function createDiscordInteraction(customId, options = {}) {
    const user = options.user ?? createDiscordUser(),
        message = options.message ?? null,
        fields = options.fields ?? null;

    const calls = [];
    const followUps = new Map();
    let response = null;

    const interaction = {
        customId,
        user,
        message,
        fields,
        calls,
        replied: false,
        deferred: false,
        ephemeral: null,
        isMessageComponent: () => fields === null,
        isModalSubmit: () => fields !== null,
        isRepliable: () => true,
        webhook: {
            async editMessage(id, data) {
                calls.push(["webhook.editMessage", id, data]);
                const message = await followUps.get(id).edit(data);
                followUps.set(id, message);
                return message;
            }
        },
        async reply(data) {
            calls.push(["reply", data]);
            response = await defaultReplyValue(data, options.replyId ?? "interaction-reply");
            interaction.replied = true;
            interaction.ephemeral = data.ephemeral ?? false;
            return data.withResponse ? { resource: { message: response } } : { interaction };
        },
        async deferReply(data) {
            calls.push(["deferReply", data]);
            interaction.deferred = true;
            interaction.ephemeral = data?.ephemeral ?? false;
        },
        async deferUpdate() {
            calls.push(["deferUpdate"]);
            response = message;
            interaction.deferred = true;
        },
        async update(data) {
            calls.push(["update", data]);
            response = await message.edit(data);
            interaction.replied = true;
            return data.withResponse ? { resource: { message: response } } : { interaction };
        },
        async editReply(data) {
            calls.push(["editReply", data]);
            response =
                response === null
                    ? await defaultReplyValue(data, options.replyId ?? "interaction-reply")
                    : await response.edit(data);
            interaction.replied = true;
            return response;
        },
        async followUp(data) {
            calls.push(["followUp", data]);
            const msg = await defaultReplyValue(data, options.replyId ?? `interaction-follow-up-${followUps.size}`);
            followUps.set(msg.id, msg);
            return msg;
        },
        async fetchReply() {
            return response;
        },
        async showModal(modal) {
            calls.push(["showModal", modal]);
            interaction.replied = true;
        }
    };

    return interaction;
}

export {
    createDiscordChannel,
    createDiscordInteraction,
    createDiscordMember,
    createDiscordMessage,
    createDiscordUser,
    defaultReplyValue
};
