import DBManager from "./DBManager.js";
import TagRevisionManager from "./revision/TagRevisionManager.js";
import TagDatabase from "../../database/TagDatabase.js";

import Tag from "../../structures/tag/Tag.js";
import FakeTagRegistry from "./FakeTagRegistry.js";

import TagVM from "../../vm/isolated-vm/TagVM.js";
import TagVM2 from "../../vm/vm2/TagVM2.js";

import { TagTypes } from "../../structures/tag/TagTypes.js";
import RevisionOperationTypes from "../../structures/revision/RevisionOperationTypes.js";
import { fileContentTypes, binaryContentTypes, binaryExtensions } from "./TagContentTypes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";
import { BinaryExtensions, TextExtensions } from "../../util/misc/FileExtensions.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import DatabaseUtil from "../../util/database/DatabaseUtil.js";
import StreamPipeline from "../../util/commands/stream/StreamPipeline.js";
import VMLanguage from "../../util/vm/VMLanguage.js";
import createuFuzzySearch from "../../util/search/uFuzzySearch.js";

import TagError from "../../errors/TagError.js";

class TagManager extends DBManager {
    static $name = "tagManager";
    static loadPriority = 0;

    static defaultListLimit = 30;
    static defaultSearchLimit = 20;
    static defaultLeaderboardLimit = 10;
    static defaultUserLeaderboardLimit = 50;

    static getNameMap(tags) {
        tags = ArrayUtil.guaranteeArray(tags, null, true);
        return new Map(tags.map(tag => [tag.name, tag]));
    }

    constructor(enabled) {
        super(enabled, "tag", "tag_db", TagDatabase);

        this.maxTagSize = getConfig().maxTagSize;

        const fallbackQuota = [this.maxTagSize.text, this.maxTagSize.script, this.maxTagSize.binary].includes(-1)
            ? -1
            : this.maxTagSize.text + this.maxTagSize.script + this.maxTagSize.binary;

        this.maxQuota = getConfig().maxQuota ?? fallbackQuota;
        this.maxTagCount = getConfig().maxTagCount;

        this.maxTagNameLength = getConfig().maxTagNameLength;
        this.tagNameRegex = new RegExp(getConfig().tagNameRegex);

        this.revisions = new TagRevisionManager(this);

        this.nameSearcher = createuFuzzySearch({
            alpha: "a-z",
            interLft: 2,
            intraMode: 1,
            intraSub: 1,
            intraTrn: 1
        });

        this.fullSearcher = createuFuzzySearch({
            alpha: "a-z"
        });

        this._tagNames = null;
    }

    isTagName(name) {
        return this.tagNameRegex.test(name);
    }

    checkName(name, throwErrors = true) {
        let msg, ref;
        name = String(name ?? "").trim();

        if (Util.empty(name)) {
            msg = "Invalid tag name";
        } else if (name.length > this.maxTagNameLength) {
            msg = `The tag name can be at most ${this.maxTagNameLength} characters long`;
            ref = {
                nameLength: name.length,
                maxLength: this.maxTagNameLength
            };
        } else if (!this.isTagName(name)) {
            msg = "The tag name must consist of Latin characters, numbers, _ or -";
        }

        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new TagError(msg, ref);
                  })()
                : name;
        } else {
            return errored ? [null, msg] : [name, null];
        }
    }

    checkBody(body, throwErrors = true, isBinary = false) {
        let msg, ref;

        if (isBinary) {
            if (Util.getByteLength(body) === 0) {
                msg = "Tag body is empty";
            }
        } else {
            body = String(body ?? "").trim();

            if (Util.empty(body)) {
                msg = "Tag body is empty";
            }
        }

        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new TagError(msg, ref);
                  })()
                : body;
        } else {
            return errored ? [null, msg] : [body, null];
        }
    }

    async exists(name, validate = false) {
        if (Array.isArray(name)) {
            if (validate) {
                name = name.map(tagName => this.checkName(tagName));
            }

            return await ArrayUtil.mapBatch(
                name,
                tagName => !FakeTagRegistry.has(tagName),
                names => this.tag_db.exists(names),
                true
            );
        } else if (validate) {
            name = this.checkName(name);
        }

        if (FakeTagRegistry.has(name)) {
            return true;
        }

        return await this.tag_db.exists(name);
    }

    async fetch(name, validate = false) {
        if (validate) {
            name = this.checkName(name);
        }

        if (FakeTagRegistry.has(name)) {
            return FakeTagRegistry.fetch(name);
        }

        const tag = await this.tag_db.fetch(name);

        return validate && tag === null
            ? (() => {
                  throw new TagError("Tag doesn't exist", name);
              })()
            : tag;
    }

    async fetchUsage(name, validate = false) {
        if (validate) {
            name = this.checkName(name);
        }

        if (FakeTagRegistry.has(name)) {
            return 0;
        }

        const usage = await this.tag_db.usageFetch(name);

        return validate && usage === null
            ? (() => {
                  throw new TagError("Tag doesn't exist", name);
              })()
            : usage;
    }

    async fetchAliases(name, validate = false) {
        if (validate) {
            name = this.checkName(name);
        }

        const isFake = FakeTagRegistry.has(name),
            aliases = await this.tag_db.fetchAliases(name, isFake);

        return validate && aliases === null
            ? (() => {
                  throw new TagError("Tag doesn't exist", name);
              })()
            : aliases;
    }

    async fetchReferences(name, validate = false) {
        if (validate) {
            name = this.checkName(name);
        }

        const aliases = await this.fetchAliases(name, false);

        if (aliases === null) {
            if (validate) {
                throw new TagError("Tag doesn't exist", name);
            }

            return null;
        }

        const pipelineAliases = await this._collectPipelineAliases(name, this.tag_db);
        return { aliases, pipelineAliases };
    }

    async fetchAlias(tag, options = true) {
        options = ObjectUtil.guaranteeObject(options, "aliasOriginal");

        const aliasOriginal = options.aliasOriginal ?? true;

        tag = Tag.from(tag, true);

        if (tag === null) {
            throw new TagError("Tag doesn't exist");
        }

        if (!tag.isAlias || tag._fetched) {
            return tag;
        }

        const rows = await this.tag_db.fetchAlias(tag.aliasName, Tag._argsSeparator),
            hops = [tag.name];

        for (const row of rows) {
            const hop = row.name;

            if (hops.includes(hop)) {
                throw new TagError("Tag recursion detected", hops.concat(hop));
            }

            hops.push(hop);
        }

        const lastRow = Util.last(rows),
            targetName = lastRow != null ? lastRow.aliasName : tag.aliasName;

        let targetTag;

        if (targetName !== null) {
            if (hops.includes(targetName)) {
                throw new TagError("Tag recursion detected", hops.concat(targetName));
            } else if (FakeTagRegistry.has(targetName)) {
                targetTag = FakeTagRegistry.fetch(targetName);
                hops.push(targetTag.name);
            } else {
                throw new TagError("Hop not found", targetName);
            }
        } else {
            targetTag = new Tag(lastRow);
        }

        const collectedArgs = ArrayUtil.compactStrings([tag.args, lastRow?.collectedArgs]).join(Tag._argsSeparator);

        targetTag._setAliasProps(hops, collectedArgs, aliasOriginal);
        targetTag._usageName = this._resolveUsageName(tag, rows, targetTag);

        if (aliasOriginal) {
            targetTag._setOriginalProps(tag);
        }

        return targetTag;
    }

    async resolveExecutionTag(tag) {
        tag = Tag.from(tag, true);
        tag = await this.fetchAlias(tag);

        if (tag.isBinary) {
            throw new TagError("Tag is a binary tag", tag.name);
        }

        if (tag.isFake) {
            return { tag, type: "fake" };
        }

        const type = tag.getScriptType();

        if (type !== TagTypes.defaults.type && !TagTypes.types.validScript.has(type)) {
            throw new TagError("Invalid tag type", type);
        }

        return { tag, type };
    }

    async execute(tag, args, values, options) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const { tag: resolvedTag, type } = await this.resolveExecutionTag(tag),
            usageName = resolvedTag._usageName ?? resolvedTag.name;

        if (!FakeTagRegistry.has(usageName)) {
            await this._incrementUsage(usageName);
        }

        switch (type) {
            case "fake":
                return await FakeTagRegistry.execute(resolvedTag, args, values, options);
            case TagTypes.defaults.type:
                return resolvedTag.body;
            default:
                return await this._runScriptTag(resolvedTag, type, args, values, options);
        }
    }

    async add(name, body, owner, meta, validate, options) {
        meta = Tag.normalizeMeta(meta);
        validate = ObjectUtil.getBooleanOptions(validate, false, { validateNew: true });

        if (validate.validateNew) {
            name = this.checkName(name);
            body = this.checkBody(body, true, meta.type === "binary");
        }

        const tag = new Tag({ name, body, owner, meta });
        this._checkTagSize(tag);
        await this._mutateTag(null, () => tag, options);

        const sample = Util.trimString(tag.body, 300, null, { showDiff: true });
        getLogger().info(
            `Added tag: "${tag.name}" with type: ${tag.type.toNumber()}, body:${LoggerUtil.formatLog(sample)}`
        );

        return tag;
    }

    async edit(tag, body, meta, validate, options) {
        validate = ObjectUtil.getBooleanOptions(validate, false, {
            validateProvided: false,
            validateNew: true,
            checkExisting: true
        });

        const name = this._resolveTagName(tag, validate.validateProvided);
        meta = Tag.normalizeMeta(meta);

        if (validate.validateNew) {
            body = this.checkBody(body, true, meta.type === "binary");
        }

        const edited = await this._mutateTag(
            name,
            current => {
                const next = new Tag({ ...current.getData(), body, bin: null, aliasName: "", args: "", meta });

                if (validate.checkExisting && current.equivalent(next)) {
                    throw new TagError("Can't update tag with the same body", current);
                }

                this._checkTagSize(next);
                next.setNew();

                return next;
            },
            options
        );

        getLogger().info(`Edited tag: "${edited.name}" with type: ${edited.getScriptType()}`);
        return edited;
    }

    async updateProps(tag, changes, validate, options) {
        changes = ObjectUtil.guaranteeObject(changes);
        validate = ObjectUtil.getBooleanOptions(validate, false, {
            validateProvided: false,
            validateNew: true
        });

        const name = this._resolveTagName(tag, validate.validateProvided);

        const updated = await this._mutateTag(
            name,
            current => {
                const data = { ...current.getData(), ...changes };

                if (Object.hasOwn(changes, "body") && !Object.hasOwn(changes, "bin")) {
                    data.bin = null;
                }

                if (changes.meta != null) {
                    data.meta = { ...current.getMeta(), ...changes.meta };
                }

                const next = new Tag(data);

                if (validate.validateNew) {
                    next.setName(this.checkName(next.name));
                    this.checkBody(next.body, true, next.isBinary);
                }

                this._checkTagSize(next);
                return next;
            },
            options
        );

        getLogger().info(`Updated properties of tag: "${updated.name}"`);
        return updated;
    }

    async alias(tag, target, args, createOptions, validate, options) {
        validate = ObjectUtil.getBooleanOptions(validate, false, {
            validateProvided: false,
            validateNew: true
        });

        target = Tag.from(target, true);

        if (target === null) {
            throw new TagError("Alias target doesn't exist");
        }

        if (validate.validateProvided) {
            this.checkName(target.name);
        }

        const create = tag === null;

        if (create && !TypeTester.isObject(createOptions)) {
            throw new TagError("No info for creating the tag provided");
        }

        const name = create ? null : this._resolveTagName(tag, validate.validateProvided);
        args = args?.trim();

        const aliased = await this._mutateTag(
            name,
            async (current, tx) => {
                const destination = target.isFake ? target : await tx.fetch(target.name);

                if (destination === null) {
                    throw new TagError("Alias target doesn't exist", target.name);
                }

                let next;

                if (current === null) {
                    const name = validate.validateNew ? this.checkName(createOptions.name) : createOptions.name;
                    next = new Tag({ name, owner: createOptions.owner });
                } else {
                    next = current.clone();
                }

                next.aliasTo(destination, args);

                if (current !== null && current.equals(next)) {
                    throw new TagError("Can't alias tag with the same target and args");
                }

                this._checkTagSize(next);
                next.setNew();

                return next;
            },
            options
        );

        getLogger().info(`Aliased tag: "${aliased.name}" to: "${target.name}".`);
        return [aliased, create];
    }

    async chown(tag, newOwner, validate = false, options) {
        const name = this._resolveTagName(tag, validate);

        const transferred = await this._mutateTag(
            name,
            current => {
                const next = current.clone({ owner: newOwner });
                next.setNew();

                return next;
            },
            options
        );

        getLogger().info(`Transferred tag: "${name}" to: ${transferred.owner}`);
        return transferred;
    }

    async rename(tag, newName, validate, options) {
        validate = ObjectUtil.getBooleanOptions(validate, false, { validateProvided: false, validateNew: true });

        const name = this._resolveTagName(tag, validate.validateProvided);

        if (validate.validateNew) {
            newName = this.checkName(newName);
        }

        if (name === newName) {
            throw new TagError("Can't update tag with the same name", name);
        }

        const renamed = await this._mutateTag(
            name,
            current => {
                const next = current.clone({ name: newName });
                next.setNew();

                return next;
            },
            options
        );

        getLogger().info(`Renamed tag: "${name}" to: "${renamed.name}"`);
        return renamed;
    }

    async delete(tag, validate = false, options) {
        const name = this._resolveTagName(tag, validate);

        const deleted = await this._mutateTag(
            name,
            current => {
                TagManager._checkDeleteTarget(current, tag);
                return null;
            },
            options
        );

        getLogger().info(`Deleted tag: "${name}".`);
        return deleted;
    }

    async deleteMany(tags, validate = false, options) {
        options = ObjectUtil.guaranteeObject(options);

        const names = tags.map(tag => this._resolveTagName(tag, validate));

        if (Util.empty(names) || ArrayUtil.hasDuplicates(names)) {
            throw new TagError("Invalid tag selection");
        }

        const deleted = await this.tag_db.transactionImmediate(async tx => {
            const rows = [];

            for (const [i, name] of names.entries()) {
                const current = await this._requireStoredTag(tx, name);
                TagManager._checkDeleteTarget(current, tags[i]);

                rows.push(current);
            }

            for (const row of rows) {
                await this._writeMutation(row, null, tx, options);
            }

            return rows;
        });

        for (const row of deleted) {
            this._publishTagNames(row, null);
            getLogger().info(`Deleted tag: "${row.name}".`);
        }

        return deleted;
    }

    async hide(tag, validate = false, options) {
        return await this._setTagVisibility(tag, true, validate, options);
    }

    async unhide(tag, validate = false, options) {
        return await this._setTagVisibility(tag, false, validate, options);
    }

    async audit(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "name");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        return await this.revisions.list(options, pagination);
    }

    async auditDetail(id, tagName) {
        return await this.revisions.getDetail(id, tagName);
    }

    async clearAudit(options) {
        return await this.tag_db.transactionImmediate(async tx => {
            const result = await this.revisions.clear(options, tx);
            return result.changes;
        });
    }

    async revert(name, revisionId, actor, options) {
        if (!this.revisions.enabled) {
            throw new TagError("Tag revisions are disabled");
        }

        options = ObjectUtil.guaranteeObject(options);

        const mod = options.mod ?? false;

        name = this.checkName(name);

        const result = await this.tag_db.transactionImmediate(async tx => {
            const subject = await this.revisions.findSubject(name, tx);

            if (subject === null) {
                throw new TagError("Tag revision history doesn't exist", name);
            }

            const latest = await this.revisions.fetchLatest(subject, tx);

            if (latest === null) {
                throw new TagError("Tag revision history doesn't exist", name);
            }

            let target;

            if (revisionId == null) {
                target = latest;
            } else {
                target = await this.revisions.fetchRevisionByIndex(subject, revisionId, tx);

                if (target === null) {
                    target = await this.revisions.fetchRevision(revisionId, tx);
                }
            }

            if (target === null || target.subjectId !== subject.id) {
                throw new TagError("Revision doesn't exist", revisionId);
            } else if (!mod && target.id !== latest.id) {
                throw new TagError("Only moderators can revert to a specific revision");
            }

            const previous = revisionId == null ? await this.revisions.fetchPrevious(target, tx) : target,
                restored = this._getRevertedTag(subject, target, previous);

            if (!mod) {
                const reverted = await this.revisions.countRevertsOf(target, tx);

                if (reverted > 0) {
                    throw new TagError("This tag edit has already been reverted");
                }

                this.revisions.validateUserRevert(actor, subject, latest, previous, restored);
            }

            const current = await tx.fetch(subject.key.name),
                changed = this.revisions.getChanges(current, restored, tx);

            if (Util.empty(changed)) {
                throw new TagError("Tag is already in the requested state", name);
            }

            const revisionOptions = this._getRevisionOptions(
                {
                    ...options,
                    revertOf: target.id,
                    restores: restored === null ? null : (previous?.id ?? target.id)
                },
                actor
            );

            if (restored !== null && current === null) {
                restored.setLastEdited();
            }

            const aliases = await this._writeTag(current, restored, tx, false);
            await this.revisions.recordRevert(subject, restored, changed, tx, revisionOptions);
            await this._recordAliasUpdates(aliases, tx, revisionOptions);

            if (restored !== null) {
                restored._targetRevision = target;
                restored._currentTag = current;
                restored._previousRevision = previous;
            }

            const revision = previous?.subjectIndex ?? target.subjectIndex ?? target.id;
            return { current, restored, revision };
        });

        this._publishTagNames(result.current, result.restored);

        getLogger().info(`Reverted tag: "${name}" to revision: ${result.revision}`);
        return result.restored;
    }

    async dump(flags = [false, "hidden"]) {
        const bitFlag = Tag.getFlag(flags),
            flag = bitFlag.isEmpty() ? null : bitFlag;

        return await this.tag_db.dump(flag);
    }

    fullDump() {
        return this.tag_db.fullDump();
    }

    async list(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "user");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const user = options.user,
            all = options.all ?? pagination.all ?? false;

        const flag = all ? null : Tag.getFlag([false, "hidden"]);

        const totalCount = await this.tag_db.count(user, flag);

        if (totalCount === 0) {
            return { items: [], totalCount };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, TagManager.defaultListLimit),
            items = await this.tag_db.list(user, flag, { limit, offset });

        return { items, totalCount };
    }

    async count(user, flags) {
        if (!Util.nonemptyString(user)) {
            user = null;
        }

        const flag = Tag.getFlag(flags);
        return await this.tag_db.count(user, flag.isEmpty() ? null : flag);
    }

    async search(query, options, pagination) {
        options = ObjectUtil.guaranteeObject(options);
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const validate = options.validate ?? false;

        if (validate) {
            this.checkName(query);
        }

        const tags = await this._getTagNames();

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, TagManager.defaultSearchLimit);

        const res = this.nameSearcher.search(tags, query, {
            maxResults: limit,
            offset
        });

        return {
            results: res.results,
            totalCount: res.other.total ?? res.results.length,
            other: res.other
        };
    }

    async fullSearch(query, options) {
        options = ObjectUtil.guaranteeObject(options, "maxResults");

        const maxResults = options.maxResults ?? options.limit ?? TagManager.defaultSearchLimit,
            offset = options.offset ?? 0;

        const flag = Tag.getFlag([false, "script", "hidden"]),
            tags = await this.tag_db.searchDump(flag);

        const res = this.fullSearcher.search(tags, query, {
            searchKey: "body",
            maxResults,
            offset
        });

        if (!res.other.hasInfo) {
            for (const x of res.results) {
                x.body = "";
            }
        }

        return res;
    }

    async fullSearchSort(query) {
        const flag = Tag.getFlag([false, "script", "hidden"]),
            tags = await this.tag_db.searchDump(flag);

        return this.fullSearcher.sort(tags, query, {
            searchKey: "body"
        });
    }

    async random(prefix, validate = false) {
        if (!Util.nonemptyString(prefix)) {
            const flag = Tag.getFlag(),
                row = await this.tag_db.random(flag.isEmpty() ? null : flag);

            return row?.name ?? null;
        } else if (validate) {
            this.checkName(prefix);
        }

        const exp = new RegExp(`^${RegexUtil.escapeRegex(prefix)}\\d+?$`);

        let tags = await this.tag_db.searchWithPrefix(prefix);
        tags = tags.filter(tag => exp.test(tag));

        return Util.randomElement(tags) ?? null;
    }

    async leaderboard(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "type");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const type = options.type,
            resolveUsers = options.resolveUsers ?? true;

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, TagManager.defaultLeaderboardLimit);

        if (limit !== -1 && (!Number.isInteger(limit) || limit < 1)) {
            throw new TagError("Invalid leaderboard limit", limit);
        }

        let leaderboard = [],
            totalCount = 0;

        switch (type) {
            case "count":
                totalCount = await this.tag_db.countLeaderboardTotal();
                leaderboard = await this.tag_db.countLeaderboard({ limit, offset });

                break;
            case "size":
                totalCount = await this.tag_db.sizeLeaderboardTotal();
                leaderboard = await this.tag_db.sizeLeaderboard({ limit, offset });

                break;
            case "uses":
            case "usage":
                totalCount = await this.tag_db.usageLeaderboardTotal();
                leaderboard = await this.tag_db.usageLeaderboard({ limit, offset });

                break;
            default:
                throw new TagError("Invalid leaderboard type: " + type, type);
        }

        if (resolveUsers) {
            await this.resolveLeaderboardUsers(leaderboard, type);
        }

        return { items: leaderboard, totalCount };
    }

    async getQuota(user) {
        const quota = await this.tag_db.quotaFetch(user);
        return quota ?? { quota: 0, count: 0 };
    }

    async resolveLeaderboardUsers(leaderboard, type) {
        const defaultUser = { username: "NOT FOUND" };

        switch (type) {
            case "count":
            case "size":
                await Promise.all(
                    leaderboard.map(async entry => {
                        if (TypeTester.isObject(entry.user) && entry.user.username) {
                            return;
                        }

                        const user = await getClient()
                            .findUserById(entry.user)
                            .catch(() => null);

                        entry.user = user ?? defaultUser;
                    })
                );

                break;
        }

        return leaderboard;
    }

    async userLeaderboard(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "user");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const user = options.user,
            onlyUsed = options.onlyUsed ?? false;

        if (!Util.nonemptyString(user)) {
            return null;
        }

        const stats = await this.tag_db.quotaUserLeaderboard(user);

        if (stats === null || stats.count <= 0) {
            return null;
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, TagManager.defaultUserLeaderboardLimit);

        const totalCount = await this.tag_db.topUserTagsTotal(user, { onlyUsed }),
            tags = limit === 0 ? [] : await this.tag_db.topUserTags(user, { limit, offset, onlyUsed });

        return {
            ...stats,
            items: tags,
            totalCount
        };
    }

    async downloadBody(t_args, msg, type) {
        const name = TagManager._getBodyName(type);

        const [target, openOptions] = TagManager._getAttachmentTarget(t_args, msg);

        if (target === null) {
            return null;
        }

        let res;

        try {
            res = await getClient().openAttachment(target, openOptions);
        } catch (err) {
            if (!Util.hasPrefix(["Message doesn't have", "Invalid content type"], err.message)) {
                throw err;
            }

            const trimmedArgs = t_args?.trimEnd() ?? "",
                attachmentUrls = DiscordUtil.getAttachmentUrls(msg).join(" ");

            const body = trimmedArgs + (Util.empty(trimmedArgs) ? "" : " ") + attachmentUrls;
            return { body, isScript: false, isBinary: false, isFile: false };
        }

        const meta = TagManager._getAttachmentMeta(res, name),
            maxSize = this._getMaxTagSize(meta.isBinary, meta.isScript),
            maxBytes = maxSize === -1 ? Infinity : Math.round(maxSize) * Util.dataBytes.kilobyte;

        let data;

        try {
            data = await getClient().readAttachment(res, { maxSize: maxBytes });
        } catch (err) {
            if (err.name === "ClientError" && err.message === "Attachment exceeds maximum size") {
                throw new TagError(`${meta.typeLabel}s can take up at most ${maxSize} kb`);
            }

            throw err;
        }

        return {
            body: meta.isBinary ? ArrayUtil.toUint8Array(data) : data.toString(),
            language: meta.language,
            isScript: meta.isScript,
            isBinary: meta.isBinary,
            isFile: true
        };
    }

    emulateTag(options) {
        options = ObjectUtil.guaranteeObject(options);

        const owner = options.owner ?? getClient().owner;

        if (!Util.nonemptyString(owner)) {
            throw new TagError("Tag owner is required for emulation");
        }

        const type = options.type === "script" ? TagTypes.defaults.scriptType : options.type;

        const meta = ObjectUtil.removeUndefinedValues({
                type,
                language: options.language
            }),
            hasMeta = !Util.empty(meta);

        return new Tag({
            name: options.name ?? "dummy-tag",
            body: options.body,
            owner,
            args: options.args,
            aliasName: options.aliasName ?? options.alias,
            meta: hasMeta ? meta : undefined
        });
    }

    static _checkDeleteTarget(current, expected) {
        if (typeof expected === "string") {
            return;
        }

        const before = Tag.from(expected).getData(),
            stored = current.getData();

        if (!Tag.dataProps.every(field => Util.sameValue(before[field], stored[field]))) {
            throw new TagError(`Tag "${current.name}" changed. Request deletion again`, current.name);
        }
    }

    static _getBodyName(type) {
        switch (type) {
            case "tag":
                return "tag";
            case "eval":
                return "script";
            default:
                throw new TagError("Invalid body type:" + type, type);
        }
    }

    static _getAttachmentTarget(t_args, msg) {
        const attach = DiscordUtil.getFirstAttachment(msg),
            openOptions = {
                allowedContentTypes: fileContentTypes
            };

        if (attach !== null || Util.nonemptyString(msg.fileUrl)) {
            return [msg, openOptions];
        }

        const value = t_args?.trim() ?? "",
            attachInfo = DiscordUtil.parseAttachmentUrl(value);

        if (attachInfo === null) {
            return [null, null];
        }

        const ext = attachInfo.ext.toLowerCase();

        if (!TextExtensions.has(ext) && ext !== BinaryExtensions.bin) {
            return [null, null];
        }

        return [
            value,
            {
                ...openOptions,
                attachInfo,
                refresh: true
            }
        ];
    }

    static _getAttachmentMeta(res, name) {
        if (binaryContentTypes.includes(res.contentType) && binaryExtensions.includes(res.ext)) {
            return {
                isBinary: true,
                isScript: false,
                language: "",
                typeLabel: `Binary ${name}`
            };
        }

        const language = VMLanguage.resolveScript({ ext: res.ext, contentType: res.contentType }, ""),
            isScript = Util.nonemptyString(language);

        return {
            isBinary: false,
            isScript,
            language,
            typeLabel: isScript ? "Script" : Util.capitalize(name)
        };
    }

    _checkTagSize(tag) {
        const tagSize = tag.getSize(),
            typeLimit = this._getMaxTagSize(tag.isBinary, tag.isScript);

        if (typeLimit !== -1 && tagSize > typeLimit) {
            const typeName = tag.isBinary ? "Binary tag" : tag.isScript ? "Script tag" : "Tag";

            throw new TagError(`${typeName}s can take up at most ${typeLimit} kb`, {
                size: tagSize,
                limit: typeLimit
            });
        }

        return tagSize;
    }

    _getMaxTagSize(isBinary, isScript) {
        if (isBinary) {
            return this.maxTagSize.binary;
        } else if (isScript) {
            return this.maxTagSize.script;
        } else {
            return this.maxTagSize.text;
        }
    }

    _getRevisionOptions(options, fallbackActor) {
        options = ObjectUtil.guaranteeObject(options);

        return ObjectUtil.removeUndefinedValues({
            actor: options.actor ?? fallbackActor,
            revertOf: options.revertOf,
            restores: options.restores,
            reason: options.reason
        });
    }

    _getRevertedTag(subject, target, previous) {
        if (target.operation === RevisionOperationTypes.create && previous === null) {
            return null;
        }

        return this.revisions.makeTag(subject, previous ?? target);
    }

    async _getTagNames() {
        const pending = (this._tagNames ??= this.dump());

        try {
            return await pending;
        } catch (err) {
            if (this._tagNames === pending) {
                this._tagNames = null;
            }

            throw err;
        }
    }

    _resolveUsageName(tag, rows, targetTag) {
        if (Util.nonemptyString(tag.args)) {
            return tag.name;
        }

        const paramHop = rows.find(row => Util.nonemptyString(row.args));
        return paramHop?.name ?? targetTag.name;
    }

    _resolveTagName(tag, validate) {
        const name = typeof tag === "string" ? tag : (Tag.from(tag, true)?.name ?? null);

        if (name === null) {
            throw new TagError("Tag doesn't exist");
        } else if (FakeTagRegistry.has(name)) {
            throw new TagError("Cannot manipulate command", name);
        }

        return validate ? this.checkName(name) : name;
    }

    async _incrementUsage(name) {
        await this.tag_db.transactionImmediate(async tx => {
            const res = await tx.usageIncrement(name);

            if (res.changes > 0) {
                return;
            }

            await tx.usageCreate(name);
            await tx.usageIncrement(name);
        });
    }

    async _runScriptTag(tag, type, args, values, options) {
        tag = Tag.from(tag);

        const evalArgs = ArrayUtil.compactStrings([args, tag.args]).join(" ");

        const inputValues = {
            tag,
            args: Util.nonemptyString(evalArgs) ? evalArgs : undefined,
            ...values
        };

        switch (type) {
            case "ivm":
                const ivm = getClient().checkComponent("VMs", "tagVM", {
                    altName: TagVM.VMname
                });

                return await ivm.runScript(tag.body, inputValues, {
                    ...options,
                    language: tag.getScriptLanguage()
                });
            case "vm2":
                const vm2 = getClient().checkComponent("VMs", "tagVM2", {
                    altName: TagVM2.VMname
                });

                return await vm2.runScript(tag.body, inputValues);
        }
    }

    async _updateQuota(user, sizeDiff, countDiff, tx) {
        let userQuota = await tx.quotaFetch(user);

        if (userQuota === null) {
            await tx.quotaCreate(user);
            userQuota = {
                quota: 0,
                count: 0
            };
        }

        if (sizeDiff === 0 && countDiff === 0) {
            return;
        }

        const newQuota = userQuota.quota + sizeDiff,
            newCount = userQuota.count + countDiff;

        if (newQuota < 0 || newCount < 0) {
            throw new TagError("Stored tag quota is inconsistent", user);
        }

        if (sizeDiff > 0 && this.maxQuota !== -1 && newQuota > this.maxQuota) {
            throw new TagError(`Maximum quota of ${this.maxQuota} kb has been exceeded`, {
                quota: newQuota,
                maxQuota: this.maxQuota
            });
        }

        if (
            countDiff > 0 &&
            this.maxTagCount !== -1 &&
            typeof this.maxTagCount === "number" &&
            newCount > this.maxTagCount
        ) {
            throw new TagError(`Maximum tag count quota of ${this.maxTagCount} has been exceeded`, {
                count: newCount,
                maxTagCount: this.maxTagCount
            });
        }

        await tx.quotaSet(user, newQuota, newCount);
        getLogger().debug(`Updated quota for: ${user} size diff: ${sizeDiff} count diff: ${countDiff}`);
    }

    async _setTagVisibility(tag, hidden, validate, options) {
        const name = this._resolveTagName(tag, validate);

        const updated = await this._mutateTag(
            name,
            current => {
                if (!hidden && current.isBinary) {
                    throw new TagError("Binary tags cannot be unhidden", name);
                } else if (hidden === current.isHidden) {
                    throw new TagError(hidden ? "Tag is already hidden" : "Tag is not hidden", name);
                }

                const next = current.clone();

                if (hidden) {
                    next.setHidden();
                } else {
                    next.unsetHidden();
                }

                next.setNew();
                return next;
            },
            options
        );

        getLogger().info(hidden ? `Hid tag: "${name}".` : `Unhid tag: "${name}".`);
        return updated;
    }

    async _requireStoredTag(tx, name) {
        const tag = await tx.fetch(name);

        if (tag === null) {
            throw new TagError("Tag doesn't exist", name);
        }

        return tag;
    }

    async _mutateTag(name, change, options) {
        options = ObjectUtil.guaranteeObject(options);

        const result = await this.tag_db.transactionImmediate(async tx => {
            const before = name === null ? null : await this._requireStoredTag(tx, name),
                after = await change(before, tx);

            await this._writeMutation(before, after, tx, options);

            return { before, after };
        });

        this._publishTagNames(result.before, result.after);
        return result.after ?? result.before;
    }

    async _writeMutation(before, after, tx, options) {
        const aliases = await this._writeTag(before, after, tx);

        const revision = this._getRevisionOptions(options, (before ?? after).owner);

        if (before === null) {
            await this.revisions.recordCreate(after, tx, revision);
        } else if (after === null) {
            await this.revisions.recordDelete(before, tx, revision);
        } else {
            await this.revisions.recordUpdate(before, after, tx, revision);
        }

        await this._recordAliasUpdates(aliases, tx, revision);
    }

    async _writeTag(before, after, tx, setRegistered = true) {
        if (after === null) {
            await tx.delete(before);
            await this._updateQuota(before.owner, -before.getSize(), -1, tx);

            return [];
        }

        const renamed = before !== null && before.name !== after.name;

        let pipelineAliases = [];

        if (before === null || renamed) {
            if (FakeTagRegistry.has(after.name)) {
                throw new TagError("Cannot manipulate command", after.name);
            }

            const existing = await tx.fetch(after.name);

            if (existing !== null) {
                throw new TagError("Tag already exists", existing);
            }

            if (renamed) {
                if (after.aliasName === before.name) {
                    after.aliasTo(after, after.args);
                }

                pipelineAliases = await this._collectPipelineAliases(before.name, tx);

                if (pipelineAliases.some(alias => alias.name === before.name)) {
                    const { text, changed } = StreamPipeline.renameTag(after.args, before.name, after.name);

                    if (changed) {
                        after.args = text;
                        this._checkTagSize(after);
                    }
                }
            }
        }

        const size = after.getSize();

        if (before === null) {
            await this._updateQuota(after.owner, size, 1, tx);
            await tx.add(after, { setRegistered });
        } else {
            const beforeSize = before.getSize();

            if (before.owner === after.owner) {
                await this._updateQuota(after.owner, size - beforeSize, 0, tx);
            } else {
                await this._updateQuota(after.owner, size, 1, tx);
                await this._updateQuota(before.owner, -beforeSize, -1, tx);
            }

            after.setLastEdited();
            await tx.updateProps(before.name, after);
        }

        if (!renamed) {
            return [];
        }

        const updates = [];

        const directAliases = await tx.updateAliases(before.name, after.name);

        for (const alias of directAliases) {
            updates.push({ before: alias.clone({ aliasName: before.name }), after: alias });
        }

        for (const alias of pipelineAliases) {
            if (alias.name === before.name) {
                continue;
            }

            const { text, changed } = StreamPipeline.renameTag(alias.args, before.name, after.name);

            if (!changed) {
                continue;
            }

            const updated = alias.clone({ args: text });
            this._checkTagSize(updated);

            await this._updateQuota(alias.owner, updated.getSize() - alias.getSize(), 0, tx);
            updated.setLastEdited();
            await tx.updateProps(alias.name, updated);

            updates.push({ before: alias, after: updated });
        }

        return updates;
    }

    async _collectPipelineAliases(targetName, db) {
        targetName = targetName.toLowerCase();

        const seen = new Set(),
            matches = [];

        for (const fakeName of FakeTagRegistry.getNames()) {
            const candidates = await db.fetchAliases(fakeName, true);

            for (const alias of candidates) {
                if (seen.has(alias.name)) {
                    continue;
                }

                seen.add(alias.name);

                if (StreamPipeline.getReferencedTags(alias.args).includes(targetName)) {
                    matches.push(alias);
                }
            }
        }

        matches.sort((a, b) => a.name.localeCompare(b.name));
        return matches;
    }

    async _recordAliasUpdates(updates, tx, options) {
        for (const { before, after } of updates) {
            await this.revisions.recordUpdate(before, after, tx, options);
        }
    }

    _publishTagNames(before, after) {
        const oldName = before !== null && !before.isHidden ? before.name : null,
            newName = after !== null && !after.isHidden ? after.name : null;

        if (oldName !== newName) {
            this._tagNames = null;
        }
    }
}

export default TagManager;
