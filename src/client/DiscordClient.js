import path from "node:path";

import axios from "axios";
import discord from "discord.js";

import EventLoader from "../loaders/event/EventLoader.js";

import { getLogger } from "../LevertClient.js";

import Util from "../util/Util.js";
import TypeTester from "../util/TypeTester.js";
import ArrayUtil from "../util/ArrayUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import DiscordUtil from "../util/DiscordUtil.js";
import { isErrorCode } from "../util/discord/ErrorCodes.js";
import StreamUtil from "../util/misc/StreamUtil.js";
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

const maxSearchChannels = 500,
    attachRefreshRoute = "/attachments/refresh-urls",
    attachRefreshLimit = 50;

const activityTypes = new Map(
    Object.entries(ActivityType)
        .filter(([name, type]) => typeof type === "number" && name !== "Custom")
        .map(([name, type]) => [name.toLowerCase(), type])
);

function normalizeAttachments(attachments) {
    return ArrayUtil.guaranteeArray(attachments, undefined, true).map((attach, i) => {
        if (TypeTester.isObject(attach)) {
            return {
                id: String(attach.id ?? i),
                filename: attach.filename ?? attach.name ?? `file-${i}`,
                content_type: attach.content_type ?? attach.contentType,
                proxy_url: attach.proxy_url ?? attach.proxyURL ?? attach.url,
                ...attach
            };
        }

        return {
            id: String(i),
            filename: `file-${i}`,
            url: String(attach)
        };
    });
}

function normalizeEmbeds(embeds) {
    return ArrayUtil.guaranteeArray(embeds, undefined, true).map(embed => DiscordUtil.getBuiltEmbed(embed));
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

    static defaultSearchOptions = {
        checkAccess: false,
        maxIndexWaitMs: 3 * Util.durationMillis.second
    };

    static defaultSearchFetchOptions = {
        limit: 25
    };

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

    static emulatableUserFields = [
        { name: "id", type: "string" },
        { name: "username", type: "string" },
        { name: "globalName", type: "string" },
        { name: "bot", type: "boolean" }
    ];

    static emulatableGuildFields = [
        { name: "id", type: "string" },
        { name: "name", type: "string" }
    ];

    static emulatableChannelFields = [
        { name: "id", type: "string" },
        { name: "type", type: "number" },
        { name: "name", type: "string" },
        { name: "lastMessageId", type: "string" }
    ];

    static emulatableMemberFields = [
        { name: "id", type: "string" },
        { name: "nick", type: "string" },
        { name: "roles", type: "array" }
    ];

    static emulatableMessageDataFields = [
        { name: "id", type: "string" },
        { name: "type", type: "number" },
        { name: "reactions", type: "array" },
        { name: "attachments", type: "array" },
        { name: "embeds", type: "array" },
        { name: "mentions", type: "any" }
    ];

    static emulatableMessageFields = Object.freeze([
        {
            name: "message",
            type: "object",
            cliPrefix: "msg",
            fields: this.emulatableMessageDataFields
        },
        {
            name: "author",
            type: "object",
            cliPrefix: "author",
            fields: this.emulatableUserFields
        },
        {
            name: "guild",
            type: "object",
            cliPrefix: "guild",
            fields: this.emulatableGuildFields
        },
        {
            name: "channel",
            type: "object",
            cliPrefix: "channel",
            fields: this.emulatableChannelFields
        },
        {
            name: "member",
            type: "object",
            fields: this.emulatableMemberFields
        }
    ]);

    constructor(intents, partials) {
        this.intents = intents ?? DiscordClient.defaultIntents;
        this.partials = partials ?? DiscordClient.defaultPartials;

        this.timeout = Util.durationMillis.minute;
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

        getLogger()?.info("Creating client...");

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
        getLogger()?.info("Logging in...");

        try {
            await this.client.login(token);
            await Util.waitForCondition(() => this.loggedIn, new ClientError("Login took too long"), this.timeout);

            return true;
        } catch (err) {
            getLogger()?.error("Error occurred while logging in:", err);

            if (exitOnFailure) {
                this.killProcess();
                return false;
            } else {
                throw err;
            }
        }
    }

    async logout(kill = false) {
        if (typeof this.onLogout === "function") {
            await this.onLogout();
        }

        await this.client.destroy();
        this.client = null;

        this.loggedIn = false;
        getLogger()?.info("Destroyed client.");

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

        getLogger()?.info(`Set activity status: "${setType} ${setText}"`);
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
            default: {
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

                if (!DiscordUtil.hasChannelPermissions(channel, member, PermissionsBitField.Flags.ViewChannel)) {
                    return null;
                }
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
            } catch {}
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
            } catch {}
        }

        const guild = new Guild(this.client, {
            id: sv_id,
            name: override.name ?? "dummy-guild"
        });

        guild.roles.cache.set(sv_id, this._createEmulatedRole(guild, sv_id, "@everyone"));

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
            } catch {}
        }

        const userOverride = ObjectUtil.guaranteeObject(override.user),
            memberOverride = override;

        const user = await this.emulateUser(user_id, userOverride);

        for (const roleId of memberOverride.roles ?? []) {
            if (guild.roles.cache.has(roleId)) {
                continue;
            }

            guild.roles.cache.set(roleId, this._createEmulatedRole(guild, roleId));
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
            } catch {}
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
            memberOverride = ObjectUtil.guaranteeObject(override.member);

        const user_id = authorOverride.id ?? this.owner ?? "0",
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
            reactions = messageOverride.reactions ?? [];

        const msg_id = messageOverride.id ?? DiscordUtil.snowflakeFromDate(new Date()),
            type = messageOverride.type ?? 0;

        const mentionOverrides = ObjectUtil.guaranteeObject(messageOverride.mentions),
            mentionUsers = ArrayUtil.guaranteeArray(mentionOverrides.users, undefined, true),
            mentionRoles = ArrayUtil.guaranteeArray(mentionOverrides.roles, undefined, true),
            mentionChannels = ArrayUtil.guaranteeArray(mentionOverrides.channels, undefined, true),
            mentionEveryone = mentionOverrides.everyone ?? false;

        const messageData = {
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
            mention_channels: mentionChannels
        };

        if (mentionOverrides.repliedUser != null) {
            messageData.referenced_message = {
                author: mentionOverrides.repliedUser
            };
        }

        const message = new Message(this.client, messageData);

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

        for (const key of ["before", "after", "around"]) {
            const msgId = Util.first(DiscordClient._parseDiscordId(fetchOptions[key], "message", Message, false));

            if (msgId !== null) {
                fetchOptions[key] = msgId;
            } else {
                delete fetchOptions[key];
            }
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

    async searchMessages(sv_id, options, searchOptions) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultSearchOptions);

        searchOptions = ObjectUtil.guaranteeObject(searchOptions);
        ObjectUtil.setValuesWithDefaults(searchOptions, searchOptions, this.constructor.defaultSearchFetchOptions);

        const guild = await this.fetchGuild(sv_id);

        if (guild === null) {
            return null;
        }

        const checkAccess = options.checkAccess,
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
            params = makeURLSearchParams({
                ...searchOptions,
                channel_id: channelIds
            });

        let data = await this.client.rest.get(route, { query: params });

        if (DiscordClient._isSearchIndexPending(data)) {
            const retryAfterMs = (data.retry_after ?? 0) * Util.durationMillis.second,
                defaultMaxWait = this.constructor.defaultSearchOptions.maxIndexWaitMs,
                maxWait = Math.min(options.maxIndexWaitMs, defaultMaxWait);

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

    async refreshAttachmentUrl(url) {
        const [refreshed] = await this.refreshAttachmentUrls(url);

        if (refreshed === null) {
            throw new ClientError("Discord did not refresh attachment URL", url);
        }

        return refreshed;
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
            getLogger()?.warn(`Failed to refresh attachment URLs: ${err.message}`);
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
            getLogger()?.warn(`Failed to refresh attachment URLs in text: ${err.message}`);
            return input;
        }
    }

    async openAttachment(msg, options) {
        options = ObjectUtil.guaranteeObject(options);

        const ctypes = ArrayUtil.compact([
            ...ArrayUtil.guaranteeArray(options.allowedContentType, null, true),
            ...ArrayUtil.guaranteeArray(options.allowedContentTypes, null, true)
        ]);

        const isString = typeof msg === "string";

        let attach = null,
            rawUrl,
            msgAttachInfo = null;

        if (isString) {
            rawUrl = msg;
        } else {
            attach = DiscordUtil.getFirstAttachment(msg);
            rawUrl = msg.fileUrl ?? attach?.url;
            msgAttachInfo = msg.attachInfo;
        }

        if (!Util.nonemptyString(rawUrl)) {
            throw new ClientError("Message doesn't have any attachments");
        }

        const attachInfo = msgAttachInfo ?? options.attachInfo ?? DiscordUtil.parseAttachmentUrl(rawUrl);

        const [ctypePrefs, extensions] = ArrayUtil.split(ctypes, type => type.startsWith("."));

        if (!Util.empty(extensions)) {
            if (Util.empty(attachInfo?.ext)) {
                throw new ClientError("Extension can only be validated for attachment URLs");
            }

            TypeTester.normalizeEnum(attachInfo.ext, extensions, "file extension", ClientError);
        }

        if (attach !== null) {
            DiscordClient._checkAttachmentContentType(ctypePrefs, attach.contentType);
        }

        const url = options.refresh ? await this.refreshAttachmentUrl(rawUrl) : rawUrl;

        const res = await axios.request({ url, responseType: "stream" }),
            rawContentType = String(attach?.contentType ?? res.headers["content-type"] ?? "");

        if (attach === null) {
            try {
                DiscordClient._checkAttachmentContentType(ctypePrefs, rawContentType);
            } catch (err) {
                res.data.destroy();
                throw err;
            }
        }

        const contentTypes = rawContentType.split(";"),
            contentType = Util.first(contentTypes).trim().toLowerCase();

        let ext = "";

        if (Util.nonemptyString(attachInfo?.ext)) {
            ext = attachInfo.ext.toLowerCase();
        } else if (Util.nonemptyString(attach?.name)) {
            ext = path.extname(attach.name).toLowerCase();
        }

        return { attach, attachInfo, contentType, ext, stream: res.data };
    }

    async readAttachment(opened, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (!TypeTester.isObject(opened) || opened.stream == null) {
            throw new ClientError("Invalid opened attachment", opened);
        }

        const limit = Util.normalizeLimit(options.maxSize, { allowZero: true }),
            maxBytes = limit === -1 ? Infinity : limit;

        const sizeError = () =>
            new ClientError("Attachment exceeds maximum size", {
                size: opened.attach?.size,
                maxSize: limit
            });

        if (opened.attach?.size > maxBytes) {
            opened.stream.destroy?.();
            throw sizeError();
        }

        try {
            return await StreamUtil.read(opened.stream, maxBytes);
        } catch (err) {
            if (err.name === "UtilError" && err.message === "Stream exceeds maximum size") {
                throw sizeError();
            }

            throw err;
        }
    }

    async findUserById(user_id, options) {
        options = ObjectUtil.guaranteeObject(options);
        ObjectUtil.setValuesWithDefaults(options, options, this.constructor.defaultUserOptions);

        let user;
        [user_id, user] = DiscordClient._parseDiscordId(user_id, "user", User);

        if (user !== null) {
            user.user = user;
            return user;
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

        user.user = user;
        return user;
    }

    async formatUser(user, options) {
        const identity = await this.resolveUserIdentity(user);
        return DiscordUtil.formatUser(identity, null, options);
    }

    async resolveUserIdentity(user) {
        if (Util.empty(user) || user === "0") {
            return null;
        }

        if (TypeTester.isObject(user) && Util.nonemptyString(user.username)) {
            return user;
        }

        const userId = typeof user === "string" ? user : user?.id;
        let fetched = null;

        try {
            fetched = await this.findUserById(userId);
        } catch {}

        return { id: userId, username: fetched?.username ?? null };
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

        const allGuilds = Array.from(this.client.guilds.cache.values()),
            otherGuilds = currentGuildId === null ? allGuilds : allGuilds.filter(guild => guild.id !== currentGuildId);

        const foundId = Util.first(DiscordUtil.findUserIds(query)),
            foundMention = Util.first(DiscordUtil.findMentions(query)),
            user_id = foundId ?? foundMention;

        if (typeof user_id !== "undefined") {
            if (options.searchMembers) {
                const member = await this._findMember(currentGuild, otherGuilds, user_id, options.window);

                if (member !== null) {
                    return [member];
                }
            }

            if (options.onlyMembers) {
                return [];
            }

            const cachedUser = this.client.users.cache.get(user_id);

            if (typeof cachedUser !== "undefined") {
                cachedUser.user = cachedUser;
                return [cachedUser];
            }

            const user = await this.findUserById(user_id);

            if (user === null) {
                return [];
            }

            user.user = user;
            return [user];
        }

        if (!options.searchMembers) {
            return [];
        }

        if (currentGuild !== null) {
            const currentCached = this._getCachedGuildMembers(currentGuild),
                currentCachedRanked = this._rankMembers(currentCached, query, options.limit);

            if (!Util.empty(currentCachedRanked)) {
                return currentCachedRanked;
            }

            const currentMembers = await this._searchGuildMembers(currentGuild, query, fetchOptions.limit),
                currentFetchedRanked = this._rankMembers(currentMembers, query, options.limit);

            if (!Util.empty(currentFetchedRanked)) {
                return currentFetchedRanked;
            }
        }

        const otherCached = otherGuilds.flatMap(guild => this._getCachedGuildMembers(guild)),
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

        getLogger()?.info(`The bot is online. Logged in as "${this.botUsername}".`);
    }

    static _parseDiscordId(id, name, _class, strictExists) {
        if (id instanceof _class) {
            return [id.id, id];
        } else if (TypeTester.isObject(id)) {
            ({ id } = id);
        }

        if (id == null) {
            if (strictExists) {
                throw new ClientError(`No ${name} ID provided`, name);
            }

            return [null, null];
        } else if (typeof id === "string") {
            if (Util.empty(id)) {
                throw new ClientError(`No ${name} ID provided (length = 0)`, name);
            }

            return [id, null];
        } else {
            throw new ClientError(`Invalid ${name} ID provided`, name);
        }
    }

    static _checkAttachmentContentType(ctypePrefs, contentType) {
        if (Util.empty(ctypePrefs)) {
            return;
        }

        if (Util.empty(contentType)) {
            throw new ClientError("Attachment doesn't have a content type");
        } else if (!Util.hasPrefix(ctypePrefs, contentType)) {
            throw new ClientError("Invalid content type: " + contentType, contentType);
        }
    }

    static _isSearchIndexPending(data) {
        return (
            data?.code === RESTJSONErrorCodes.IndexNotYetAvailable ||
            (typeof data?.retry_after === "number" && !Array.isArray(data?.messages))
        );
    }

    _createEmulatedRole(guild, id, name = id) {
        return new Role(
            this.client,
            {
                id,
                name,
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
    }

    async _loadEvents() {
        if (Util.empty(this.eventsDir)) {
            throw new ClientError("Events directory not set");
        }

        const eventLoader = new EventLoader(this.eventsDir, this.client, getLogger(), {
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
        if (currentGuild !== null) {
            const cached = currentGuild.members.cache.get(user_id);

            if (typeof cached !== "undefined") {
                return cached;
            }
        }

        for (const guild of otherGuilds) {
            const cached = guild.members.cache.get(user_id);

            if (typeof cached !== "undefined") {
                return cached;
            }
        }

        if (currentGuild !== null) {
            const member = await this.fetchMember(currentGuild, user_id);

            if (member !== null) {
                return member;
            }
        }

        for (let i = 0; i < otherGuilds.length; i += windowSize) {
            const batch = otherGuilds.slice(i, i + windowSize);

            const members = await Promise.all(batch.map(guild => this.fetchMember(guild, user_id))),
                member = members.find(Boolean);

            if (typeof member !== "undefined") {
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

    _getCachedGuildMembers(guild) {
        return Array.from(guild.members.cache.values());
    }

    async _searchGuildMembers(guild, query, limit) {
        try {
            const members = await guild.members.fetch({ query, limit });
            return Array.isArray(members) ? members : Array.from(members.values());
        } catch {
            return [];
        }
    }

    async _searchGuildsInWindows(guilds, query, limit, fetchLimit, windowSize) {
        for (let i = 0; i < guilds.length; i += windowSize) {
            const batch = guilds.slice(i, i + windowSize);

            const batchMembers = (
                await Promise.all(batch.map(guild => this._searchGuildMembers(guild, query, fetchLimit)))
            ).flat();

            const ranked = this._rankMembers(batchMembers, query, limit);

            if (!Util.empty(ranked)) {
                return ranked;
            }
        }

        return [];
    }

    async _resolveSearchChannels(guild, member, options, checkAccess) {
        const me = guild.members.me ?? null,
            accessMember = checkAccess ? member : null,
            requested = ArrayUtil.guaranteeArray(options.channelId ?? options.channelIds, null, true);

        if (!Util.empty(requested)) {
            const channelIds = [];

            for (const ch_id of requested) {
                const channel = await this.fetchChannel(ch_id, { checkAccess, user_id: options.user_id });

                if (channel === null) {
                    return null;
                }

                const channelGuildId = channel.guildId ?? channel.guild?.id;

                if (channelGuildId !== guild.id || !DiscordUtil.isSearchableChannel(channel, accessMember, me)) {
                    return null;
                }

                channelIds.push(channel.id);
            }

            return channelIds;
        }

        if (Util.empty(guild.channels.cache)) {
            return undefined;
        }

        return Array.from(guild.channels.cache.values())
            .filter(channel => DiscordUtil.isSearchableChannel(channel, accessMember, me))
            .slice(0, maxSearchChannels)
            .map(channel => channel.id);
    }

    _hydrateSearchMessage(guild, rawMsg) {
        if (rawMsg instanceof Message) {
            return rawMsg;
        }

        const channel = guild.channels.cache.get(rawMsg.channel_id) ?? null;

        if (channel?.messages?._add != null) {
            return channel.messages._add(rawMsg, false);
        }

        return new Message(this.client, { guild_id: guild.id, ...rawMsg });
    }

    async _refreshAttachmentBatch(urls) {
        const refreshed = new Map();

        for (let i = 0; i < urls.length; i += attachRefreshLimit) {
            const batch = urls.slice(i, i + attachRefreshLimit);

            const data = await this.client.rest.post(attachRefreshRoute, {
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
            if (typeof refreshed.get(url) !== "undefined") {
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

                if (typeof resolved !== "undefined") {
                    refreshed.set(original, resolved);
                }
            }
        }

        return refreshed;
    }
}

export default DiscordClient;
