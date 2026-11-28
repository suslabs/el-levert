import discord from "discord.js";

import EventLoader from "../loaders/event/EventLoader.js";

import Util from "../util/Util.js";
import TypeTester from "../util/TypeTester.js";
import ArrayUtil from "../util/ArrayUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import DiscordUtil from "../util/DiscordUtil.js";
import { isErrorCode } from "../util/discord/ErrorCodes.js";
import createuFuzzySearch from "../util/search/uFuzzySearch.js";

import ClientError from "../errors/ClientError.js";

const {
    Client,

    DiscordAPIError,
    RESTJSONErrorCodes,
    Routes,
    makeURLSearchParams,

    GatewayIntentBits,
    Partials,

    ActivityType,
    ChannelType,

    PermissionsBitField,

    Guild,
    GuildMember,
    BaseChannel,
    TextChannel,
    Message,
    User,
    Role
} = discord;

const activityTypes = new Map(
    Object.entries(ActivityType)
        .filter(([name, type]) => typeof type === "number" && name !== "Custom")
        .map(([name, type]) => [name.toLowerCase(), type])
);

function normalizeAttachments(attachments) {
    attachments = ArrayUtil.guaranteeArray(attachments).filter(item => item != null);

    return attachments.map((attach, i) => {
        if (TypeTester.isObject(attach)) {
            return {
                id: String(attach.id ?? i),
                filename: attach.filename ?? attach.name ?? `file-${i}`,
                content_type: attach.content_type ?? attach.contentType,
                proxy_url: attach.proxy_url ?? attach.proxyURL ?? attach.url,
                ...attach
            };
        } else {
            return {
                id: String(i),
                filename: `file-${i}`,
                url: String(attach)
            };
        }
    });
}

function normalizeEmbeds(embeds) {
    return ArrayUtil.guaranteeArray(embeds)
        .filter(item => item != null)
        .map(embed => DiscordUtil.getBuiltEmbed(embed));
}

class DiscordClient {
    static defaultIntents = [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.DirectMessages
    ];

    static defaultPartials = [Partials.Channel];

    static defaultDiscordOptions = {
        failIfNotExists: false
    };

    static clientOptions = ["wrapEvents", "eventsDir", "loginTimeout", "mentionUsers", "pingReply"];

    static defaultGuildOptions = {
        cache: true
    };

    static defaultMemberOptions = {
        cache: true
    };

    static defaultChannelOptions = {
        cache: true,
        checkAccess: false
    };

    static defaultMessageOptions = {
        cache: true,
        checkAccess: false
    };

    static defaultMessagesOptions = {
        checkAccess: false
    };

    static defaultMessagesFetchOptions = {
        limit: 50
    };

    static defaultSearchLimit = 25;
    static maxSearchLimit = 25;
    static maxSearchChannels = 500;
    static attachRefreshRoute = "/attachments/refresh-urls";
    static attachRefreshLimit = 50;
    static maxSearchIndexWaitMs = (3 * Util.durationSeconds.second) / Util.durationSeconds.milli;
    static readMessagePermissions =
        PermissionsBitField.Flags.ViewChannel | PermissionsBitField.Flags.ReadMessageHistory;

    static defaultUserOptions = {
        cache: true
    };

    static defaultUsersOptions = {
        onlyMembers: false,
        searchMembers: true,
        limit: 10,
        window: 5
    };

    static defaultUsersFetchOptions = {
        limit: 50
    };

    static memberSearcher = createuFuzzySearch();

    static emulatableUserFields = Object.freeze([
        Object.freeze({
            name: "id",
            type: "string"
        }),
        Object.freeze({
            name: "username",
            type: "string"
        }),
        Object.freeze({
            name: "globalName",
            type: "string"
        }),
        Object.freeze({
            name: "bot",
            type: "boolean"
        })
    ]);

    static emulatableGuildFields = Object.freeze([
        Object.freeze({
            name: "id",
            type: "string"
        }),
        Object.freeze({
            name: "name",
            type: "string"
        })
    ]);

    static emulatableChannelFields = Object.freeze([
        Object.freeze({
            name: "id",
            type: "string"
        }),
        Object.freeze({
            name: "type",
            type: "number"
        }),
        Object.freeze({
            name: "name",
            type: "string"
        }),
        Object.freeze({
            name: "lastMessageId",
            type: "string"
        })
    ]);

    static emulatableMemberFields = Object.freeze([
        Object.freeze({
            name: "id",
            type: "string"
        }),
        Object.freeze({
            name: "nick",
            type: "string"
        }),
        Object.freeze({
            name: "roles",
            type: "array"
        })
    ]);

    static emulatableMessageDataFields = Object.freeze([
        Object.freeze({
            name: "id",
            type: "string"
        }),
        Object.freeze({
            name: "type",
            type: "number"
        }),
        Object.freeze({
            name: "reactions",
            type: "array"
        }),
        Object.freeze({
            name: "attachments",
            type: "array"
        }),
        Object.freeze({
            name: "embeds",
            type: "array"
        }),
        Object.freeze({
            name: "mentions",
            type: "any"
        })
    ]);

    static emulatableMessageFields = Object.freeze([
        Object.freeze({
            name: "message",
            type: "object",
            cliPrefix: "msg",
            fields: this.emulatableMessageDataFields
        }),
        Object.freeze({
            name: "author",
            type: "object",
            cliPrefix: "author",
            fields: this.emulatableUserFields
        }),
        Object.freeze({
            name: "guild",
            type: "object",
            cliPrefix: "guild",
            fields: this.emulatableGuildFields
        }),
        Object.freeze({
            name: "channel",
            type: "object",
            cliPrefix: "channel",
            fields: this.emulatableChannelFields
        }),
        Object.freeze({
            name: "member",
            type: "object",
            fields: this.emulatableMemberFields
        })
    ]);

    constructor(intents, partials) {
        this.intents = intents ?? DiscordClient.defaultIntents;
        this.partials = partials ?? DiscordClient.defaultPartials;

        this.timeout = 60 / Util.durationSeconds.milli;
        this.mentionUsers = false;
        this.pingReply = true;

        this.client = null;
        this.buildClient();

        this.wrapEvents = false;
        this.eventsDir = "";
    }

    buildClient() {
        if (this.client !== null) {
            throw new ClientError("Can't create a new client before disposing the old one");
        }

        this.logger?.info("Creating client...");

        const options = {
            intents: this.intents,
            partials: this.partials,

            rest: {},
            ...this.constructor.defaultDiscordOptions
        };

        options.rest.timeout = this.timeout + 1;

        const client = new Client(options);

        this.client = client;
        this.loggedIn = false;

        this.setOptions();
    }

    setOptions(options) {
        this.options = {};
        const optionsList = TypeTester.isObject(options) ? this.constructor.clientOptions : [];

        for (const key of optionsList) {
            if (!Object.hasOwn(options, key)) {
                continue;
            }

            const option = typeof options[key] === "function" ? options[key].bind(this) : options[key];

            this.options[key] = option;
            this[key] = option;
        }

        this.client.options.allowedMentions = {
            repliedUser: this.pingReply,
            parse: this.mentionUsers ? ["users", "roles"] : []
        };
    }

    getAllowedMentions(users) {
        return { repliedUser: this.pingReply, parse: this.mentionUsers ? ["roles"] : [], users };
    }

    async login(token, exitOnFailure = false) {
        this.logger?.info("Logging in...");

        try {
            await this.client.login(token);
            await Util.waitForCondition(() => this.loggedIn, new ClientError("Login took too long"), this.timeout);

            return true;
        } catch (err) {
            this.logger?.error("Error occurred while logging in:", err);

            if (exitOnFailure) {
                this.killProcess();
                return false;
            } else {
                throw err;
            }
        }
    }

    logout(kill = false) {
        if (typeof this.onLogout === "function") {
            this.onLogout();
        }

        this.client.destroy();
        this.client = null;

        this.loggedIn = false;
        this.logger?.info("Destroyed client.");

        if (kill) {
            this.killProcess();
        }
    }

    setActivity(config) {
        if (!TypeTester.isObject(config)) {
            throw new ClientError("Invalid activity config");
        }

        const name = String(config.type ?? "")
                .trim()
                .toLowerCase(),
            type = activityTypes.get(name);

        if (typeof type === "undefined") {
            const valid = Array.from(activityTypes.values(), value => ActivityType[value]);
            throw new ClientError(`Invalid activity type: ${name}. Valid types are: ${valid.join(" ")}`);
        }

        const activityText = String(config.text ?? "").trim();

        if (Util.empty(activityText)) {
            throw new ClientError("Invalid activity text");
        }

        const presence = this.client.user.setActivity(activityText, { type }),
            activity = Util.first(presence.activities);

        const setType = ActivityType[activity.type],
            setText = activity.name;

        this.logger?.info(`Set activity status: "${setType} ${setText}"`);
        return activity;
    }

    async fetchGuild(sv_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultGuildOptions);

        let guild;
        [sv_id, guild] = DiscordClient._parseDiscordId(sv_id, "guild", Guild);

        if (guild !== null) {
            return guild;
        }

        try {
            guild = await this.client.guilds.fetch(sv_id, {
                force: !options.cache
            });
        } catch (err) {
            if (isErrorCode("unknownGuild", err)) {
                return null;
            }

            throw err;
        }

        return guild;
    }

    async fetchMember(sv_id, user_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultMemberOptions);

        const guild = await this.fetchGuild(sv_id, options);

        if (guild === null) {
            return null;
        }

        let member;
        [user_id, member] = DiscordClient._parseDiscordId(user_id, "member", GuildMember);

        if (member !== null) {
            return member;
        }

        try {
            member = await guild.members.fetch(user_id, {
                force: !options.cache
            });
        } catch (err) {
            if (isErrorCode("unknownMember", err)) {
                return null;
            }

            throw err;
        }

        return member;
    }

    async fetchChannel(ch_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultChannelOptions);

        let channel;
        [ch_id, channel] = DiscordClient._parseDiscordId(ch_id, "channel", BaseChannel);

        if (channel === null) {
            try {
                channel = await this.client.channels.fetch(ch_id, {
                    force: !options.cache
                });
            } catch (err) {
                if (isErrorCode("channelInaccessible", err)) {
                    return null;
                }

                throw err;
            }
        }

        if (!options.checkAccess) {
            return channel;
        }

        const user_id = options.user_id;

        switch (channel.type) {
            case ChannelType.DM:
                if (user_id == null) {
                    throw new ClientError("No user ID provided");
                } else if (typeof user_id === "string") {
                    if (Util.empty(user_id)) {
                        throw new ClientError("No user ID provided (length = 0)");
                    } else if (channel.recipientId !== user_id) {
                        return null;
                    }
                } else {
                    throw new ClientError("Invalid user ID provided");
                }

                break;
            default:
                const member = await this.fetchMember(channel.guild, user_id);

                if (member === null) {
                    return null;
                }

                if (member.guild !== channel.guild) {
                    throw new ClientError("The member's guild isn't the same as the channel's guild", {
                        memberGuild: member.guild,
                        channelGuild: channel.guild
                    });
                }

                if (!DiscordClient._hasChannelPermissions(channel, member, PermissionsBitField.Flags.ViewChannel)) {
                    return null;
                }
        }

        return channel;
    }

    async fetchMessage(ch_id, msg_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultMessageOptions);

        const channel = await this.fetchChannel(ch_id, options);

        if (channel === null || !channel.isTextBased()) {
            return null;
        }

        let message;
        [msg_id, message] = DiscordClient._parseDiscordId(msg_id, "message", Message);

        if (message !== null) {
            return message;
        }

        try {
            message = await channel.messages.fetch(msg_id, {
                force: !options.cache
            });
        } catch (err) {
            if (isErrorCode("unknownMessage", err)) {
                return null;
            }

            throw err;
        }

        return message;
    }

    async emulateUser(user_id, override) {
        override = ObjectUtil.guaranteeObject(override);
        user_id = override.id ?? user_id ?? "0";

        if (Util.empty(Object.keys(override)) && user_id !== "0") {
            try {
                const user = await this.findUserById(user_id);

                if (user !== null) {
                    return user;
                }
            } catch (err) {}
        }

        return new User(this.client, {
            id: user_id,
            username: override.username ?? "dummy-user",
            global_name: override.globalName ?? null,
            discriminator: "0",
            bot: override.bot ?? false
        });
    }

    async emulateGuild(sv_id, override) {
        override = ObjectUtil.guaranteeObject(override);
        sv_id = override.id ?? sv_id ?? "0";

        if (Util.empty(Object.keys(override)) && sv_id !== "0") {
            try {
                const guild = await this.fetchGuild(sv_id);

                if (guild !== null) {
                    return guild;
                }
            } catch (err) {}
        }

        const guild = new Guild(this.client, {
            id: sv_id,
            name: override.name ?? "dummy-guild"
        });

        const everyoneRole = new Role(
            this.client,
            {
                id: sv_id,
                name: "@everyone",
                color: 0,
                hoist: false,
                position: 0,
                permissions: 0n,
                managed: false,
                mentionable: false,
                colors: {
                    primary_color: 0,
                    secondary_color: null,
                    tertiary_color: null
                }
            },
            guild
        );

        guild.roles.cache.set(sv_id, everyoneRole);

        return guild;
    }

    async emulateMember(user_id, sv_id, guild, override) {
        override = ObjectUtil.guaranteeObject(override);
        user_id = override.id ?? user_id ?? "0";

        if (Util.empty(Object.keys(override)) && user_id !== "0" && sv_id !== "0") {
            try {
                const member = await this.fetchMember(sv_id, user_id);

                if (member !== null) {
                    return member;
                }
            } catch (err) {}
        }

        const userOverride = ObjectUtil.guaranteeObject(override.user),
            memberOverride = override;

        const user = await this.emulateUser(user_id, userOverride);

        for (const roleId of memberOverride.roles ?? []) {
            if (guild.roles.cache.has(roleId)) {
                continue;
            }

            guild.roles.cache.set(
                roleId,
                new Role(
                    this.client,
                    {
                        id: roleId,
                        name: roleId,
                        color: 0,
                        hoist: false,
                        position: 0,
                        permissions: 0n,
                        managed: false,
                        mentionable: false,
                        colors: {
                            primary_color: 0,
                            secondary_color: null,
                            tertiary_color: null
                        }
                    },
                    guild
                )
            );
        }

        const member = new GuildMember(
            this.client,
            {
                nick: memberOverride.nick ?? null,
                roles: memberOverride.roles ?? []
            },
            guild
        );

        member.user = user;
        member.nick = memberOverride.nick ?? null;
        member.nickname = memberOverride.nick ?? null;

        if (!this.client.guilds.cache.has(guild.id)) {
            guild.members.cache.set(user_id, member);
        }

        return member;
    }

    async emulateChannel(ch_id, guild, override) {
        override = ObjectUtil.guaranteeObject(override);
        ch_id = override.id ?? ch_id ?? "0";

        if (Util.empty(Object.keys(override)) && ch_id !== "0") {
            try {
                const channel = await this.fetchChannel(ch_id);

                if (channel !== null) {
                    return channel;
                }
            } catch (err) {}
        }

        const channel = new TextChannel(
            guild,
            {
                id: ch_id,
                type: override.type ?? ChannelType.GuildText,
                name: override.name ?? "dummy-channel",
                guild_id: guild.id,
                last_message_id: override.lastMessageId ?? null
            },
            this.client
        );

        if (!this.client.guilds.cache.has(guild.id)) {
            guild.channels.cache.set(ch_id, channel);
        }

        return channel;
    }

    async emulateMessage(content, override) {
        override = ObjectUtil.guaranteeObject(override);

        const messageOverride = ObjectUtil.guaranteeObject(override.message),
            guildOverride = ObjectUtil.guaranteeObject(override.guild),
            channelOverride = ObjectUtil.guaranteeObject(override.channel),
            authorOverride = ObjectUtil.guaranteeObject(override.author),
            memberOverride = ObjectUtil.guaranteeObject(override.member),
            user_id = authorOverride.id ?? this.owner ?? "0",
            sv_id = guildOverride.id ?? "0",
            ch_id = channelOverride.id ?? "0";

        const guild = await this.emulateGuild(sv_id, guildOverride),
            channel = await this.emulateChannel(ch_id, guild, channelOverride),
            member = await this.emulateMember(user_id, guild.id, guild, {
                ...memberOverride,
                user: authorOverride
            });

        content = content ?? "";

        const embeds = normalizeEmbeds(messageOverride.embeds),
            attachments = normalizeAttachments(messageOverride.attachments),
            msg_id = messageOverride.id ?? DiscordUtil.snowflakeFromDate(new Date()),
            type = messageOverride.type ?? 0,
            reactions = messageOverride.reactions ?? [],
            mentionOverrides = ObjectUtil.guaranteeObject(messageOverride.mentions),
            mentionUsers = ArrayUtil.guaranteeArray(mentionOverrides.users, undefined, true),
            mentionRoles = ArrayUtil.guaranteeArray(mentionOverrides.roles, undefined, true),
            mentionChannels = ArrayUtil.guaranteeArray(mentionOverrides.channels, undefined, true),
            mentionEveryone = mentionOverrides.everyone ?? false,
            referencedMessage =
                mentionOverrides.repliedUser == null
                    ? null
                    : {
                          author: mentionOverrides.repliedUser
                      };

        const message = new Message(this.client, {
            id: msg_id,
            channel_id: channel.id,
            guild_id: guild.id,
            content,
            author: member.user,
            type,
            embeds,
            components: [],
            attachments,
            reactions,
            mentions: mentionUsers,
            mention_roles: mentionRoles,
            mention_everyone: mentionEveryone,
            mention_channels: mentionChannels,
            ...(referencedMessage === null
                ? {}
                : {
                      referenced_message: referencedMessage
                  })
        });

        message.author = member.user;
        message.reactions = reactions;

        Object.defineProperty(message, "channel", {
            get() {
                return channel;
            },
            configurable: true
        });

        Object.defineProperty(message, "guild", {
            get() {
                return guild;
            },
            configurable: true
        });

        Object.defineProperty(message, "member", {
            get() {
                return member;
            },
            configurable: true
        });

        return message;
    }

    async fetchMessages(ch_id, options, fetchOptions) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultMessagesOptions);

        const channel = await this.fetchChannel(ch_id, options);

        if (channel === null) {
            return null;
        }

        fetchOptions = ObjectUtil.guaranteeObject(fetchOptions);
        ObjectUtil.setValuesWithDefaults(fetchOptions, fetchOptions, this.constructor.defaultMessagesFetchOptions);
        fetchOptions.force = !options.cache;

        {
            const parseAsMessage = msg_id =>
                Util.first(DiscordClient._parseDiscordId(msg_id, "message", Message, false)) ?? undefined;

            fetchOptions.before = parseAsMessage(fetchOptions.before);
            fetchOptions.after = parseAsMessage(fetchOptions.after);
            fetchOptions.around = parseAsMessage(fetchOptions.around);
        }

        let messages = null;

        try {
            messages = await channel.messages.fetch(fetchOptions);
        } catch (err) {
            if (err instanceof DiscordAPIError) {
                return null;
            }

            throw err;
        }

        return messages;
    }

    async searchMessages(sv_id, options) {
        options = ObjectUtil.guaranteeObject(options);

        const guild = await this.fetchGuild(sv_id);

        if (guild === null) {
            return null;
        }

        const checkAccess = options.checkAccess ?? false,
            member = checkAccess ? await this.fetchMember(guild, options.user_id) : null;

        if (checkAccess && member === null) {
            return null;
        }

        const channelIds = await this._resolveSearchChannels(guild, member, options, checkAccess);

        if (channelIds === null) {
            return null;
        } else if (Array.isArray(channelIds) && Util.empty(channelIds)) {
            return {
                totalResults: 0,
                documentsIndexed: null,
                doingDeepHistoricalIndex: false,
                messages: []
            };
        }

        const route = Routes.guildMessagesSearch(guild.id),
            params = makeURLSearchParams(DiscordClient._buildSearchQuery(options, channelIds));

        let data = await this.client.rest.get(route, { query: params });

        if (DiscordClient._isSearchIndexPending(data)) {
            const retryAfterMs = (data.retry_after ?? 0) / Util.durationSeconds.milli,
                maxWait = Math.min(
                    options.maxIndexWaitMs ?? DiscordClient.maxSearchIndexWaitMs,
                    DiscordClient.maxSearchIndexWaitMs
                );

            if (retryAfterMs > 0 && retryAfterMs <= maxWait) {
                await Util.delay(retryAfterMs, options.signal);
                data = await this.client.rest.get(route, { query: params });
            }
        }

        if (DiscordClient._isSearchIndexPending(data)) {
            throw new ClientError("Server message search index is still warming up", {
                retryAfter: data.retry_after,
                documentsIndexed: data.documents_indexed
            });
        }

        const rawMessages = (data?.messages ?? []).flat().filter(Boolean),
            messages = rawMessages.map(rawMsg => this._hydrateSearchMessage(guild, rawMsg));

        return {
            totalResults: data?.total_results ?? messages.length,
            documentsIndexed: data?.documents_indexed ?? null,
            doingDeepHistoricalIndex: Boolean(data?.doing_deep_historical_index),
            messages
        };
    }

    async refreshAttachmentUrls(urls) {
        urls = ArrayUtil.guaranteeArray(urls);

        if (Util.empty(urls)) {
            return [];
        }

        const normalized = urls.map(url => DiscordUtil.normalizeAttachmentUrl(url)),
            targets = normalized.filter(Util.nonemptyString);

        if (Util.empty(targets)) {
            return urls.map(() => null);
        }

        const resolved = await this._resolveAttachmentRefreshMap(targets);
        return normalized.map(key => resolved.get(key) ?? null);
    }

    async refreshExpiredAttachmentUrls(urls, now = Date.now()) {
        urls = ArrayUtil.guaranteeArray(urls);

        if (Util.empty(urls)) {
            return [];
        }

        const normalized = urls.map(url => DiscordUtil.normalizeAttachmentUrl(url)),
            targets = ArrayUtil.unique(
                normalized.filter(
                    url =>
                        Util.nonemptyString(url) &&
                        DiscordUtil.isAttachmentUrl(url) &&
                        DiscordUtil.isAttachmentExpired(url, now)
                )
            );

        if (Util.empty(targets)) {
            return urls;
        }

        try {
            const resolved = await this._resolveAttachmentRefreshMap(targets);

            return urls.map((raw, i) => {
                const key = normalized[i];
                return resolved.get(key) ?? raw;
            });
        } catch (err) {
            this.logger?.warn(`Failed to refresh attachment URLs: ${err.message}`);
            return urls;
        }
    }

    async refreshAttachmentText(input, options) {
        options = ObjectUtil.guaranteeObject(options);

        const targets = DiscordUtil.collectAttachmentUrls(input, {
            onlyExpired: options.onlyExpired ?? true,
            now: options.now ?? Date.now()
        });

        if (Util.empty(targets)) {
            return input;
        }

        try {
            const resolved = await this._resolveAttachmentRefreshMap(targets);
            return DiscordUtil.replaceAttachmentUrlsInText(input, resolved);
        } catch (err) {
            this.logger?.warn(`Failed to refresh attachment URLs in text: ${err.message}`);
            return input;
        }
    }

    async findUserById(user_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultUserOptions);

        let user;
        [user_id, user] = DiscordClient._parseDiscordId(user_id, "user", User);

        if (user !== null) {
            return ((user.user = user), user);
        }

        try {
            user = await this.client.users.fetch(user_id, {
                force: !options.cache
            });
        } catch (err) {
            if (isErrorCode("unknownUser", err)) {
                return null;
            }

            throw err;
        }

        return ((user.user = user), user);
    }

    async formatUser(user, discord = false, options) {
        if (Util.empty(user) || user === "0") {
            return "invalid";
        }

        if (TypeTester.isObject(user) && Util.nonemptyString(user.username)) {
            return DiscordUtil.formatUser(user, null, discord, options);
        }

        const userId = typeof user === "string" ? user : user?.id;
        let fetched = null;

        try {
            fetched = await this.findUserById(userId);
        } catch (err) {}

        const username = fetched?.username ?? null;
        return DiscordUtil.formatUser(username, userId, discord, options);
    }

    async findUsers(query, options, fetchOptions) {
        query = String(query ?? "").trim();

        if (Util.empty(query)) {
            throw new ClientError("No query provided");
        }

        options = ObjectUtil.guaranteeObject(options, "sv_id");
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultUsersOptions);

        fetchOptions = ObjectUtil.guaranteeObject(fetchOptions);
        ObjectUtil.setValuesWithDefaults(fetchOptions, fetchOptions, this.constructor.defaultUsersFetchOptions);

        const sv_id = options.sv_id ?? options.guildId ?? options.guild?.id;

        let currentGuild = null;

        if (typeof sv_id === "string") {
            currentGuild = await this.fetchGuild(sv_id);
        }

        let currentGuildId;

        if (currentGuild !== null) {
            currentGuildId = currentGuild.id;
        } else if (typeof sv_id === "string") {
            currentGuildId = sv_id;
        } else {
            currentGuildId = null;
        }

        const allGuilds = Array.from(this.client.guilds.cache.values());

        const otherGuilds =
            currentGuildId === null ? allGuilds : allGuilds.filter(guild => guild.id !== currentGuildId);

        const foundId = Util.first(DiscordUtil.findUserIds(query)),
            foundMention = Util.first(DiscordUtil.findMentions(query));

        const user_id = foundId ?? foundMention;

        if (typeof user_id !== "undefined") {
            if (options.searchMembers) {
                const member = await this._findMember(currentGuild, otherGuilds, user_id, options.window);

                if (member != null) {
                    return [member];
                }
            }

            if (options.onlyMembers) {
                return [];
            }

            const cachedUser = this.client.users.cache.get(user_id);

            if (cachedUser != null) {
                return ((cachedUser.user = cachedUser), [cachedUser]);
            }

            const user = await this.findUserById(user_id);
            return user ? ((user.user = user), [user]) : [];
        }

        if (!options.searchMembers) {
            return [];
        }

        if (currentGuild !== null) {
            const currentCached = DiscordClient._getCachedGuildMembers(currentGuild),
                currentCachedRanked = this._rankMembers(currentCached, query, options.limit);

            if (!Util.empty(currentCachedRanked)) {
                return currentCachedRanked;
            }

            const currentMembers = await DiscordClient._searchGuildMembers(currentGuild, query, fetchOptions.limit),
                currentFetchedRanked = this._rankMembers(currentMembers, query, options.limit);

            if (!Util.empty(currentFetchedRanked)) {
                return currentFetchedRanked;
            }
        }

        const otherCached = otherGuilds.flatMap(guild => DiscordClient._getCachedGuildMembers(guild)),
            otherCachedRanked = this._rankMembers(otherCached, query, options.limit);

        if (!Util.empty(otherCachedRanked)) {
            return otherCachedRanked;
        }

        return await this._searchGuildsInWindows(otherGuilds, query, options.limit, fetchOptions.limit, options.window);
    }

    killProcess() {
        if (typeof this.onKill === "function") {
            this.onKill();
        }

        process.exit(0);
    }

    onReady() {
        this.loggedIn = true;

        this.botId = this.client.user.id;
        this.botUsername = this.client.user.username;

        this.logger?.info(`The bot is online. Logged in as "${this.botUsername}".`);
    }

    static _parseDiscordId(id, name, _class, strictExists) {
        if (id instanceof _class) {
            const obj = id;
            return [obj.id, id];
        } else if (TypeTester.isObject(id)) {
            ({ id } = id);
        }

        if (id == null) {
            return strictExists
                ? (() => {
                      throw new ClientError(`No ${name} ID provided`, name);
                  })()
                : [null, null];
        } else if (typeof id === "string") {
            if (Util.empty(id)) {
                throw new ClientError(`No ${name} ID provided (length = 0)`, name);
            }

            return [id, null];
        } else {
            throw new ClientError(`Invalid ${name} ID provided`, name);
        }
    }

    static _getCachedGuildMembers(guild) {
        if (guild.members?.cache == null) {
            return [];
        }

        return Array.from(guild.members.cache.values());
    }

    static async _searchGuildMembers(guild, query, limit) {
        try {
            const members = await guild.members.fetch({ query, limit });
            return Array.isArray(members) ? members : Array.from(members.values());
        } catch {
            return [];
        }
    }

    static _hasChannelPermissions(channel, member, permissions) {
        if (member === null) {
            return true;
        }

        const target = DiscordUtil.isThreadChannel(channel) ? channel.parent : channel,
            perms = target?.memberPermissions(member, true) ?? null;

        return perms !== null && perms.has(permissions);
    }

    static _buildSearchQuery(options, channelIds) {
        return ObjectUtil.removeUndefinedValues({
            limit: Util.clamp(options.limit ?? DiscordClient.defaultSearchLimit, 1, DiscordClient.maxSearchLimit),
            channel_id: Util.empty(channelIds) ? undefined : channelIds,
            offset:
                typeof options.offset === "number" && options.offset > 0
                    ? Util.clamp(options.offset, 0, 9975)
                    : undefined,
            content: Util.nonemptyString(options.content) ? options.content.slice(0, 1024) : undefined,
            author_id: Util.empty(options.authorIds) ? undefined : options.authorIds.slice(0, 100),
            author_type: Util.empty(options.authorTypes) ? undefined : options.authorTypes,
            min_id: Util.nonemptyString(options.minId) ? options.minId : undefined,
            max_id: Util.nonemptyString(options.maxId) ? options.maxId : undefined,
            has: Util.empty(options.has) ? undefined : options.has,
            pinned: typeof options.pinned === "boolean" ? options.pinned : undefined,
            mentions: Util.empty(options.mentions) ? undefined : options.mentions.slice(0, 100),
            sort_by: Util.nonemptyString(options.sortBy) ? options.sortBy : undefined,
            sort_order: Util.nonemptyString(options.sortOrder) ? options.sortOrder : undefined,
            include_nsfw: typeof options.includeNsfw === "boolean" ? options.includeNsfw : undefined
        });
    }

    static _isSearchIndexPending(data) {
        return (
            data?.code === RESTJSONErrorCodes.IndexNotYetAvailable ||
            (typeof data?.retry_after === "number" && !Array.isArray(data?.messages))
        );
    }

    async _loadEvents() {
        if (Util.empty(this.eventsDir)) {
            throw new ClientError("Events directory not set");
        }

        const eventLoader = new EventLoader(this.eventsDir, this.client, this.logger, {
            client: this.client,
            wrapFunc: this._wrapEvent,
            wrapEvents: this.wrapEvents
        });

        await eventLoader.load();
        this._eventLoader = eventLoader;
    }

    _unloadEvents() {
        if (!this._eventLoader?.loaded) {
            throw new ClientError("Can't unload events, events were never loaded");
        }

        this._eventLoader.removeListeners();
        delete this._eventLoader;
    }

    async _findMember(currentGuild, otherGuilds, user_id, windowSize) {
        if (currentGuild != null) {
            const cached = currentGuild.members.cache.get(user_id);

            if (cached != null) {
                return cached;
            }
        }

        for (const guild of otherGuilds) {
            const cached = guild.members.cache.get(user_id);

            if (cached != null) {
                return cached;
            }
        }

        if (currentGuild != null) {
            const member = await this.fetchMember(currentGuild, user_id);

            if (member != null) {
                return member;
            }
        }

        for (let i = 0; i < otherGuilds.length; i += windowSize) {
            const batch = otherGuilds.slice(i, i + windowSize);

            const members = await Promise.all(batch.map(guild => this.fetchMember(guild, user_id))),
                member = members.find(Boolean);

            if (member != null) {
                return member;
            }
        }

        return null;
    }

    _rankMembers(members, query, limit) {
        if (Util.empty(members)) {
            return [];
        }

        const uniqueMembers = ArrayUtil.unique(members, "id");

        return this.constructor.memberSearcher.search(uniqueMembers, query, {
            maxResults: limit,
            searchKey: "displayName"
        }).results;
    }

    async _searchGuildsInWindows(guilds, query, limit, fetchLimit, windowSize) {
        for (let i = 0; i < guilds.length; i += windowSize) {
            const batch = guilds.slice(i, i + windowSize);

            const batchMembers = (
                await Promise.all(batch.map(guild => DiscordClient._searchGuildMembers(guild, query, fetchLimit)))
            ).flat();

            const ranked = this._rankMembers(batchMembers, query, limit);

            if (!Util.empty(ranked)) {
                return ranked;
            }
        }

        return [];
    }

    async _resolveSearchChannels(guild, member, options, checkAccess) {
        const me = guild.members?.me ?? null,
            requested = ArrayUtil.guaranteeArray(options.channelId ?? options.channelIds, null, true);

        const isReadable = channel =>
            channel.isTextBased() &&
            (!checkAccess ||
                DiscordClient._hasChannelPermissions(channel, member, DiscordClient.readMessagePermissions)) &&
            DiscordClient._hasChannelPermissions(channel, me, DiscordClient.readMessagePermissions);

        if (!Util.empty(requested)) {
            const channelIds = [];

            for (const ch_id of requested) {
                const channel = await this.fetchChannel(ch_id, { checkAccess, user_id: options.user_id }),
                    channelGuildId = channel?.guildId ?? channel?.guild?.id;

                if (channel === null || channelGuildId !== guild.id || !isReadable(channel)) {
                    return null;
                }

                channelIds.push(channel.id);
            }

            return channelIds;
        }

        if ((guild.channels?.cache?.size ?? 0) === 0) {
            return undefined;
        }

        return Array.from(guild.channels.cache.values())
            .filter(isReadable)
            .slice(0, DiscordClient.maxSearchChannels)
            .map(channel => channel.id);
    }

    _hydrateSearchMessage(guild, rawMsg) {
        if (rawMsg instanceof Message) {
            return rawMsg;
        }

        const channel = guild.channels?.cache?.get(rawMsg.channel_id) ?? null;

        if (channel?.messages?._add != null) {
            return channel.messages._add(rawMsg, false);
        }

        return new Message(this.client, { guild_id: guild.id, ...rawMsg });
    }

    async _refreshAttachmentBatch(urls) {
        const refreshed = new Map();

        for (let i = 0; i < urls.length; i += DiscordClient.attachRefreshLimit) {
            const batch = urls.slice(i, i + DiscordClient.attachRefreshLimit);

            const data = await this.client.rest.post(DiscordClient.attachRefreshRoute, {
                body: { attachment_urls: batch }
            });

            for (const entry of data.refreshed_urls) {
                refreshed.set(entry.original, entry.refreshed);
            }
        }

        return refreshed;
    }

    async _resolveAttachmentRefreshMap(urls) {
        const refreshed = await this._refreshAttachmentBatch(urls),
            fallbacks = [];

        for (const url of ArrayUtil.unique(urls)) {
            if (refreshed.get(url) != null) {
                continue;
            }

            const canonical = DiscordUtil.canonicalAttachmentUrl(url);

            if (Util.nonemptyString(canonical) && canonical !== url) {
                fallbacks.push([url, canonical]);
            }
        }

        if (!Util.empty(fallbacks)) {
            const canonicalMap = await this._refreshAttachmentBatch(
                ArrayUtil.unique(fallbacks.map(([, canonical]) => canonical))
            );

            for (const [original, canonical] of fallbacks) {
                const resolved = canonicalMap.get(canonical);

                if (resolved != null) {
                    refreshed.set(original, resolved);
                }
            }
        }

        return refreshed;
    }
}

export default DiscordClient;
