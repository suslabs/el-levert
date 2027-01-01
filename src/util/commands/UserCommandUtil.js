import RevisionActors from "../../structures/revision/RevisionActors.js";

import { getClient } from "../../LevertClient.js";

import { fmt, code } from "../../structures/text/format.js";

import Util from "../Util.js";
import DiscordUtil from "../DiscordUtil.js";
import ObjectUtil from "../ObjectUtil.js";

const UserCommandUtil = Object.freeze({
    parse: (ctx, text) => {
        if (typeof text === "undefined") {
            return { omitted: true };
        }

        text = String(text).trim();

        if (["me", "self"].includes(text.toLowerCase())) {
            return { id: ctx.author.id };
        }

        const id = DiscordUtil.parseUserToken(text);

        if (id !== null) {
            return { id };
        }

        if (Util.empty(text) || /^<[@#]/.test(text)) {
            return { error: fmt`Invalid user. Supply a user ID or mention.` };
        }

        return { query: text };
    },

    readId: (ctx, text) => UserCommandUtil.parse(ctx, text).id ?? null,

    readActor: (ctx, text) => {
        if (typeof text !== "undefined") {
            const lower = String(text).trim().toLowerCase();

            if (RevisionActors.has(lower)) {
                return lower;
            }
        }

        return UserCommandUtil.readId(ctx, text);
    },

    resolveActor: async ctx => {
        let text = ctx.arg("user");

        if (typeof text === "undefined") {
            return { actor: null };
        }

        text = String(text).trim();

        const lower = text.toLowerCase();

        if (RevisionActors.has(lower)) {
            return { actor: lower };
        }

        const { id, error } = await UserCommandUtil.resolveKey(ctx, text);
        return error ? { error } : { actor: id };
    },

    resolveKey: async (ctx, text) => {
        const parsed = UserCommandUtil.parse(ctx, text);

        if (parsed.omitted) {
            return { error: fmt`Supply a user.` };
        }

        if (parsed.error || parsed.id) {
            return parsed;
        }

        const { record, error } = await UserCommandUtil._find(ctx, parsed.query, { live: true });

        if (error || record === null) {
            return { error: error ?? UserCommandUtil._unresolved(text) };
        }

        return { id: record.id };
    },

    resolve: async (ctx, text, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const defaultSelf = options.defaultSelf ?? false,
            onlyMembers = options.onlyMembers ?? false,
            fallback = options.fallback ?? false,
            live = options.live ?? false;

        const parsed = UserCommandUtil.parse(ctx, text);

        if (parsed.error) {
            return parsed;
        }

        if (parsed.omitted && !defaultSelf) {
            return { error: fmt`Supply a user.` };
        }

        let id = parsed.omitted ? ctx.author.id : parsed.id;

        let record;

        if (typeof id === "undefined") {
            const result = await UserCommandUtil._find(ctx, parsed.query, { live, onlyMembers });

            if (result.error) {
                return result;
            }

            record = result.record;
            id = record?.id ?? parsed.query;
        } else {
            let selfMember = null;

            if (id === ctx.author.id) {
                selfMember = ctx.member ?? ctx.guild?.members.cache.get(id) ?? null;
            }

            if (id === ctx.author.id && (!onlyMembers || selfMember !== null)) {
                record = {
                    id,
                    username: ctx.author.username,
                    nickname: selfMember?.nickname ?? null
                };
            } else {
                record = await getClient().userManager.getUser(id, { guildId: ctx.guildId, onlyMembers, live });
            }
        }

        if (record === null && (onlyMembers || !fallback)) {
            const label = parsed.omitted ? ctx.author.username : String(text).trim();
            return { error: fmt`User ${code(label)} not found.` };
        }

        const target = {
            id,
            username: record?.username ?? id,
            nickname: record?.nickname ?? null,
            isSelf: id === ctx.author.id,
            missing: record === null
        };

        return { target };
    },

    _find: async (ctx, query, options) => {
        const result = await getClient().userManager.search(query, {
            ...options,
            guildId: ctx.guildId,
            limit: options.live ? 1 : 2,
            fuzzy: !options.live,
            stopOnExact: true
        });

        const { matches, exactCount, complete } = result;

        if (!complete) {
            return { error: fmt`Lookup for ${code(query)} was incomplete. Supply a user ID or mention.` };
        }

        if (Util.empty(matches)) {
            return { record: null };
        }

        if (exactCount > 1 || (exactCount === 0 && Util.multiple(matches))) {
            return { error: UserCommandUtil._unresolved(query) };
        }

        return { record: Util.first(matches) };
    },

    _unresolved: query => fmt`Could not identify ${code(query)}. Supply a user ID or mention.`
});

export default UserCommandUtil;
