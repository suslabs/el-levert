import DBManager from "./DBManager.js";
import UserDatabase from "../../database/UserDatabase.js";

import UserRecord from "../../structures/user/UserRecord.js";

import UserMatchSources from "../../structures/user/UserMatchSources.js";

import { getClient, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";
import IntervalLoop from "../../util/misc/IntervalLoop.js";
import createuFuzzySearch from "../../util/search/uFuzzySearch.js";

import ManagerError from "../../errors/ManagerError.js";

class UserManager extends DBManager {
    static $name = "userManager";
    static loadPriority = -1;

    static batchSize = 250;
    static windowSize = 5;
    static guildLimit = 50;
    static verificationLimit = 50;

    static defaultOptions = {
        guildId: null,
        window: this.windowSize,
        onlyMembers: false,
        searchMembers: true,
        live: false
    };

    static defaultSearchOptions = {
        ...this.defaultOptions,
        limit: 10,
        fuzzy: true,
        stopOnExact: false
    };

    constructor() {
        super(true, "user", "user_db", UserDatabase);

        this._active = false;
        this._ops = new Set();
        this._requests = new Map();
        this._superseded = new Map();

        this._pending = new Map();
        this._writing = null;
        this._loop = new IntervalLoop(
            () => this.flush(),
            Util.durationMillis.minute,
            err => getLogger().error("Could not persist observed users:", err)
        );
    }

    async load() {
        await super.load();
        this._loop.start();
        this._active = true;
    }

    async unload() {
        this._active = false;

        const stopping = this._loop.stop();

        await Promise.allSettled(this._ops);
        await stopping;

        await super.unload(async () => {
            await this._writing;
            await this.flush();
        });
    }

    observe(user) {
        if (!this._active || !UserManager._complete(user)) {
            return;
        }

        const record = UserRecord.fromUser(user);
        this._queue(record);

        if (this._requests.has(user.id)) {
            this._superseded.set(user.id, record);
        }
    }

    flush() {
        this._writing ??= this._writePending().finally(() => {
            this._writing = null;
        });

        return this._writing;
    }

    async getUser(id, options) {
        options = UserManager._options(options, UserManager.defaultOptions);
        return await this._run(() => this._getUser(id, options));
    }

    getUsers(ids) {
        return this._run(() => this._getUsers(ids));
    }

    async search(query, options) {
        if (typeof query === "string") {
            query = query.trim();
        }

        if (!Util.nonemptyString(query)) {
            throw new ManagerError("No query provided");
        }

        options = UserManager._options(options, UserManager.defaultSearchOptions);

        if (!Number.isSafeInteger(options.limit) || options.limit < 1) {
            throw new ManagerError("Invalid user search limit");
        }

        const id = DiscordUtil.parseUserToken(query);

        if (id !== null) {
            const record = await this._run(() => this._getUser(id, options)),
                matches = record === null ? [] : [record];

            return { matches, exactCount: matches.length, complete: true };
        }

        if (options.onlyMembers && !options.searchMembers) {
            return { matches: [], exactCount: 0, complete: true };
        }

        return await this._run(() => this._search(query, options));
    }

    static _searcher = createuFuzzySearch({ unicode: true });
    static _interruptedErrors = new Set(["AbortError", "GatewayRateLimitError", "RateLimitError", "TimeoutError"]);
    static _invalidIds = ["0", "unknown"];

    static _options(options, defaults) {
        options = ObjectUtil.setValuesWithDefaults({}, options, defaults);

        if (!Number.isSafeInteger(options.window) || options.window < 1) {
            throw new ManagerError("Invalid guild search window");
        }

        options.window = Math.min(options.window, this.windowSize);
        return options;
    }

    static _isInvalidId(id) {
        return !Util.nonemptyString(id) || this._invalidIds.includes(id);
    }

    static _complete(user) {
        if (user.partial || !Util.nonemptyString(user.username)) {
            return false;
        }

        if (typeof user.bot !== "boolean" || typeof user.globalName === "undefined") {
            return false;
        }

        return !this._isInvalidId(user.id);
    }

    static _isCompleteMember(member) {
        return typeof member !== "undefined" && this._complete(member.user);
    }

    static _sameIdentity(a, b) {
        return a.username === b.username && a.globalName === b.globalName && a.bot === b.bot;
    }

    static _applyIdentity(target, record) {
        target.username = record.username;
        target.globalName = record.globalName;
        target.bot = record.bot;
        target.user = record.user ?? target.user;
    }

    static _identityNames(record) {
        return [record.username, record.nickname, record.globalName];
    }

    static _matchesExact(record, key) {
        const names = this._identityNames(record);
        return names.some(name => Util.nonemptyString(name) && UserRecord.nameKey(name) === key);
    }

    static _fields(records) {
        const fields = [];

        for (const record of records) {
            const names = this._identityNames(record);

            for (const [tier, name] of names.entries()) {
                if (Util.nonemptyString(name)) {
                    fields.push({ record, name: UserRecord.nameKey(name), tier });
                }
            }
        }

        return fields;
    }

    static _matching(records, key) {
        const fields = this._fields(records),
            matches = this._searcher.filter(fields, key, { searchKey: "name" });

        const matched = new Set();

        for (const field of fields) {
            if (field.name === key) {
                matched.add(field.record);
            }
        }

        for (const idx of matches.inds ?? []) {
            matched.add(fields[idx].record);
        }

        return matched;
    }

    static _compareCandidates(a, b, guildId) {
        const aStored = a.source === UserMatchSources.stored,
            bStored = b.source === UserMatchSources.stored;

        if (aStored !== bStored) {
            return aStored ? 1 : -1;
        }

        const aLocal = a.member?.guild.id === guildId,
            bLocal = b.member?.guild.id === guildId;

        if (aLocal !== bLocal) {
            return aLocal ? -1 : 1;
        }

        const idOrder = a.id.localeCompare(b.id);

        if (idOrder !== 0) {
            return idOrder;
        }

        return (a.member?.guild.id ?? "").localeCompare(b.member?.guild.id ?? "");
    }

    _queue(record) {
        const previous = this._pending.get(record.id),
            unchanged = typeof previous !== "undefined" && UserManager._sameIdentity(previous, record);

        if (unchanged && record.lastSeen <= previous.lastSeen) {
            return;
        }

        const firstSeen = Math.min(previous?.firstSeen ?? record.firstSeen, record.firstSeen),
            lastSeen = Math.max(previous?.lastSeen ?? record.lastSeen, record.lastSeen),
            updatedAt = unchanged ? previous.updatedAt : lastSeen;

        const snapshot = record.clone({
            source: UserMatchSources.pending,
            firstSeen,
            lastSeen,
            updatedAt
        });

        this._pending.set(record.id, snapshot);
    }

    async _writePending() {
        const records = Array.from(this._pending.values());

        for (let i = 0; i < records.length; i += UserManager.batchSize) {
            const batch = records.slice(i, i + UserManager.batchSize);
            await this.user_db.upsertMany(batch);

            for (const record of batch) {
                if (this._pending.get(record.id) === record) {
                    this._pending.delete(record.id);
                }
            }
        }
    }

    async _run(cb) {
        if (!this._active) {
            throw new ManagerError("User manager is stopped");
        }

        const task = cb();
        this._ops.add(task);

        try {
            return await task;
        } finally {
            this._ops.delete(task);
        }
    }

    async _fetch(id) {
        const existing = this._requests.get(id);

        if (typeof existing !== "undefined") {
            return await existing;
        }

        const request = this._refresh(id);
        this._requests.set(id, request);

        try {
            return await request;
        } finally {
            this._requests.delete(id);
            this._superseded.delete(id);
        }
    }

    async _refresh(id) {
        const user = await getClient().fetchUser(id, { cache: false });

        const newer = this._superseded.get(id);

        if (typeof newer !== "undefined") {
            return newer;
        }

        if (user === null) {
            return null;
        }

        const record = UserRecord.fromUser(user);
        this._queue(record);

        return record;
    }

    _guilds(guildId) {
        const guilds = getClient().client.guilds.cache,
            preferred = guilds.get(guildId);

        const others = [];

        for (const guild of guilds.values()) {
            if (guild !== preferred) {
                others.push(guild);
            }
        }

        return { preferred, others };
    }

    async _fetchMember(guild, id) {
        const member = await getClient().fetchMember(guild, id);

        if (member === null || !UserManager._complete(member.user)) {
            return null;
        }

        if (!this._superseded.has(id)) {
            this._queue(UserRecord.fromUser(member.user));
        }

        return member;
    }

    async _findMember(id, options) {
        const { preferred, others } = this._guilds(options.guildId);

        if (typeof preferred !== "undefined") {
            const cached = preferred.members.cache.get(id),
                member =
                    !options.live && UserManager._isCompleteMember(cached)
                        ? cached
                        : await this._fetchMember(preferred, id);

            if (member !== null) {
                return member;
            }
        }

        if (!options.live) {
            for (const guild of others) {
                const member = guild.members.cache.get(id);

                if (UserManager._isCompleteMember(member)) {
                    return member;
                }
            }
        }

        let firstErr = null;

        for (let i = 0; i < others.length; i += options.window) {
            const guilds = others.slice(i, i + options.window),
                results = await Promise.allSettled(guilds.map(guild => this._fetchMember(guild, id)));

            for (const result of results) {
                if (result.status === "rejected") {
                    firstErr ??= result.reason;
                } else if (result.value !== null) {
                    return result.value;
                }
            }
        }

        if (firstErr !== null) {
            throw firstErr;
        }

        return null;
    }

    async _getUser(id, options) {
        const member = options.searchMembers ? await this._findMember(id, options) : null;

        if (options.onlyMembers) {
            return member === null ? null : UserRecord.fromUser(member.user, member);
        }

        if (options.live) {
            const record = await this._fetch(id);

            if (record === null || member === null) {
                return record;
            }

            return UserRecord.fromUser(record.user, member, record.lastSeen);
        }

        if (member !== null) {
            const record = UserRecord.fromUser(member.user, member);

            const pending = this._pending.get(id);

            if (typeof pending !== "undefined") {
                UserManager._applyIdentity(record, pending);
            }

            return record;
        }

        const users = await this._getUsers([id], true);
        return users.get(id) ?? null;
    }

    async _getUsers(ids, strict = false) {
        const requested = new Set(ids);

        const users = new Map(),
            missing = [];

        for (const id of requested) {
            if (UserManager._isInvalidId(id)) {
                continue;
            }

            const pending = this._pending.get(id);

            if (typeof pending !== "undefined") {
                users.set(id, pending.clone({ source: UserMatchSources.pending }));
                continue;
            }

            const cached = getClient().client.users.cache.get(id);

            if (typeof cached !== "undefined" && UserManager._complete(cached)) {
                users.set(id, UserRecord.fromUser(cached));
            } else {
                missing.push(id);
            }
        }

        for (let i = 0; i < missing.length; i += UserManager.batchSize) {
            const batch = missing.slice(i, i + UserManager.batchSize),
                records = await this.user_db.fetchMany(batch);

            for (const record of records) {
                users.set(record.id, record);
            }
        }

        const unknown = missing.filter(id => !users.has(id));

        for (let i = 0; i < unknown.length; i += UserManager.windowSize) {
            const batch = unknown.slice(i, i + UserManager.windowSize),
                results = await Promise.allSettled(batch.map(id => this._fetch(id)));

            for (const result of results) {
                if (result.status === "rejected") {
                    if (strict) {
                        throw result.reason;
                    }

                    getLogger().warn("Could not fetch user for display:", result.reason);
                } else if (result.value !== null) {
                    users.set(result.value.id, result.value);
                }
            }
        }

        for (const id of requested) {
            const pending = this._pending.get(id);

            if (typeof pending !== "undefined") {
                users.set(id, pending.clone({ source: UserMatchSources.pending }));
            }
        }

        return users;
    }

    async _search(query, options) {
        const state = {
            query,
            key: UserRecord.nameKey(query),
            options,
            candidates: new Map(),
            stored: new Map(),
            verified: new Set(),
            complete: true
        };

        if (options.searchMembers) {
            await this._searchGuilds(state);
        }

        if (options.onlyMembers) {
            const ranked = this._rank(state, options.fuzzy);
            return {
                matches: ranked.matches.slice(0, options.limit),
                exactCount: ranked.exactCount,
                complete: state.complete
            };
        }

        this._searchCache(state, getClient().client.users.cache, false, options.fuzzy);

        const records = await this.user_db.findByName(query);
        this._addStored(state, records);

        this._searchPending(state, false);

        let ranked = await this._reconcile(state, false);

        const needFuzzy =
            options.fuzzy && (options.stopOnExact ? ranked.exactCount === 0 : ranked.exactCount < options.limit);

        if (needFuzzy) {
            this._searchPending(state, true);
            await this._searchStored(state);
            ranked = await this._reconcile(state, true);
        }

        const { matches, exactCount } = ranked;
        return { matches: matches.slice(0, options.limit), exactCount, complete: state.complete };
    }

    _searchCache(state, cache, members, fuzzy) {
        const entries = [];

        for (const item of cache.values()) {
            const member = members ? item : null,
                user = members ? item.user : item;

            if (!UserManager._complete(user)) {
                continue;
            }

            const entry = {
                user,
                member,
                username: user.username,
                globalName: user.globalName,
                nickname: member?.nickname
            };

            if (fuzzy || UserManager._matchesExact(entry, state.key)) {
                entries.push(entry);
            }
        }

        const matched = fuzzy ? UserManager._matching(entries, state.key) : entries;

        for (const { user, member } of matched) {
            if (member !== null) {
                this._addMember(state, UserRecord.fromUser(user, member));
            } else if (!state.candidates.has(user.id)) {
                state.candidates.set(user.id, [UserRecord.fromUser(user)]);
            }
        }
    }

    _addMember(state, record) {
        const records = state.candidates.get(record.id);

        if (typeof records === "undefined") {
            state.candidates.set(record.id, [record]);
            return;
        }

        const idx = records.findIndex(item => item.member.guild.id === record.member.guild.id);

        if (idx < 0) {
            records.push(record);
        } else {
            records[idx] = record;
        }
    }

    async _searchGuilds(state) {
        const { preferred, others } = this._guilds(state.options.guildId);

        const windows = [];

        if (typeof preferred !== "undefined") {
            windows.push([preferred]);
        }

        for (let i = 0; i < others.length; i += state.options.window) {
            windows.push(others.slice(i, i + state.options.window));
        }

        for (const guilds of windows) {
            for (const guild of guilds) {
                this._searchCache(state, guild.members.cache, true, state.options.fuzzy);
            }

            const requests = guilds.map(guild =>
                getClient().searchGuildMembers(guild, state.query, UserManager.guildLimit)
            );
            const results = await Promise.allSettled(requests);

            for (const result of results) {
                if (result.status === "rejected") {
                    this._searchFailure(state, result.reason);
                    continue;
                }

                if (result.value.length >= UserManager.guildLimit) {
                    state.complete = false;
                }

                for (const member of result.value) {
                    if (!UserManager._complete(member.user)) {
                        continue;
                    }

                    const record = UserRecord.fromUser(member.user, member);
                    this._addMember(state, record);

                    if (!this._superseded.has(member.id)) {
                        this._queue(record);
                    }
                }
            }
        }
    }

    _searchFailure(state, err) {
        const interrupted = UserManager._interruptedErrors.has(err.name),
            unavailable = err.status === 429 || err.status >= 500;

        if (!interrupted && !unavailable && !isErrorCode("lookupUnavailable", err)) {
            throw err;
        }

        state.complete = false;
        getLogger().warn("Incomplete Discord user search:", err);
    }

    _replaceIdentity(state, record) {
        const records = state.candidates.get(record.id);

        if (records?.some(item => item.user !== null)) {
            for (const item of records) {
                UserManager._applyIdentity(item, record);
            }
        } else {
            state.candidates.set(record.id, [record]);
        }
    }

    _syncPending(state) {
        for (const id of state.candidates.keys()) {
            const pending = this._pending.get(id);

            if (typeof pending !== "undefined") {
                this._replaceIdentity(state, pending);
            }
        }
    }

    _searchPending(state, fuzzy) {
        const unmatched = [];

        for (const record of this._pending.values()) {
            if (state.candidates.has(record.id) || state.verified.has(record.id)) {
                continue;
            }

            if (UserManager._matchesExact(record, state.key)) {
                state.candidates.set(record.id, [record.clone({ source: UserMatchSources.pending })]);
            } else if (fuzzy) {
                unmatched.push(record);
            }
        }

        if (Util.empty(unmatched)) {
            return;
        }

        for (const record of UserManager._matching(unmatched, state.key)) {
            state.candidates.set(record.id, [record.clone({ source: UserMatchSources.pending })]);
        }
    }

    _addStored(state, records) {
        for (const record of records) {
            if (state.verified.has(record.id)) {
                continue;
            }

            state.stored.set(record.id, record);

            if (!state.candidates.has(record.id)) {
                state.candidates.set(record.id, [record]);
            }
        }
    }

    async _searchStored(state) {
        let after = "";

        for (;;) {
            const page = await this.user_db.listNames(after, UserManager.batchSize);

            if (Util.empty(page)) {
                break;
            }

            const ids = [];

            for (const { id } of UserManager._matching(page, state.key)) {
                if (!state.stored.has(id) && !state.verified.has(id)) {
                    ids.push(id);
                }
            }

            if (!Util.empty(ids)) {
                const records = await this.user_db.fetchMany(ids);
                this._addStored(state, records);
            }

            if (page.length < UserManager.batchSize) {
                break;
            }

            after = Util.last(page).id;
        }
    }

    _rank(state, fuzzy) {
        const records = Array.from(state.candidates.values()).flat(),
            guildId = state.options.guildId;

        const fields = UserManager._fields(records),
            exact = fields.filter(field => field.name === state.key);

        exact.sort((a, b) => a.tier - b.tier || UserManager._compareCandidates(a.record, b.record, guildId));

        const selected = new Map();

        for (const { record } of exact) {
            if (!selected.has(record.id)) {
                selected.set(record.id, record);
            }
        }

        const exactCount = selected.size;

        if (fuzzy && exactCount < state.options.limit) {
            const remaining = fields.filter(field => !selected.has(field.record.id));
            remaining.sort((a, b) => UserManager._compareCandidates(a.record, b.record, guildId));

            const sorted = UserManager._searcher.sort(remaining, state.key, { searchKey: "name" }),
                { results } = UserManager._searcher.slice(sorted, 0, null, { infoThresh: sorted.total });

            for (const { record } of results) {
                if (!selected.has(record.id)) {
                    selected.set(record.id, record);
                }
            }
        }

        return { matches: Array.from(selected.values()), exactCount };
    }

    async _reconcile(state, fuzzy) {
        for (;;) {
            this._syncPending(state);

            const ranked = this._rank(state, fuzzy);

            const count = Math.max(state.options.limit, ranked.exactCount);

            const candidates = ranked.matches.slice(0, count).filter(record => {
                if (state.verified.has(record.id)) {
                    return false;
                }

                return state.options.live || record.source !== UserMatchSources.member;
            });

            if (Util.empty(candidates)) {
                return ranked;
            }

            const budget = UserManager.verificationLimit - state.verified.size;

            if (budget === 0) {
                state.complete = false;

                if (state.options.live) {
                    for (const id of state.candidates.keys()) {
                        if (!state.verified.has(id)) {
                            state.candidates.delete(id);
                        }
                    }

                    return this._rank(state, fuzzy);
                }

                return ranked;
            }

            const batch = candidates.slice(0, Math.min(budget, UserManager.windowSize));

            const results = await Promise.allSettled(batch.map(record => this._fetch(record.id)));

            for (const [i, result] of results.entries()) {
                const id = batch[i].id;
                state.verified.add(id);

                if (result.status === "rejected") {
                    this._searchFailure(state, result.reason);

                    if (state.options.live) {
                        state.candidates.delete(id);
                    }
                } else if (result.value !== null) {
                    this._replaceIdentity(state, result.value);
                } else {
                    state.candidates.delete(id);

                    if (!state.options.live && state.stored.has(id)) {
                        this._replaceIdentity(state, state.stored.get(id));
                    }
                }
            }
        }
    }
}

export default UserManager;
