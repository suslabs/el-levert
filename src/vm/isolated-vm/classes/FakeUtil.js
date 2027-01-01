import ivm from "isolated-vm";
const { ExternalCopy } = ivm;

import FakeMsg from "./FakeMsg.js";
import FakeUser from "./FakeUser.js";

import { TagTypes } from "../../../structures/tag/TagTypes.js";

import { getClient, getConfig } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";
import { transpileScript } from "../../../util/vm/transpileScript.js";

import VMError from "../../../errors/VMError.js";
import { VMErrors } from "../VMErrors.js";

const FakeUtil = Object.freeze({
    getInfo: () => ({
        version: getClient().version,
        env: `${getConfig().botName} ${getClient().version}`,

        timeLimit: getClient().tagVM.timeLimit,
        inspectorEnabled: getClient().tagVM.enableInspector,

        outCharLimit: getConfig().limits.outCharLimit,
        outLineLimit: getConfig().limits.outLineLimit
    }),

    delay: (context, ms) => {
        ms = Number(ms);

        if (!Number.isFinite(ms)) {
            throw new VMError("Delay must be a finite number");
        }

        const signal = context.abortSignal;

        if (signal.aborted) {
            throw new VMError(VMErrors.timeout.out);
        }

        const remaining = context.timeRemaining,
            hasLimit = Number.isFinite(remaining);

        if (hasLimit && remaining <= 0) {
            throw new VMError(VMErrors.timeout.out);
        }

        const timedOut = hasLimit && ms > remaining,
            waitMs = VMUtil.normalizeDelay(timedOut ? remaining : ms);

        return new Promise((resolve, reject) => {
            const onAbort = () => {
                clearTimeout(timer);
                reject(new VMError(VMErrors.timeout.out));
            };

            const timer = setTimeout(() => {
                signal.removeEventListener("abort", onAbort);

                if (timedOut) {
                    reject(new VMError(VMErrors.timeout.out));
                } else {
                    resolve();
                }
            }, waitMs);

            signal.addEventListener("abort", onAbort, { once: true });
        });
    },

    fetchTag: async (name, options) => {
        options = ObjectUtil.guaranteeObject(options, "aliasOriginal");

        const aliasOriginal = options.aliasOriginal ?? false;

        const [checkedName, err] = getClient().tagManager.checkName(name, false);

        if (err !== null) {
            return null;
        }

        let tag = await getClient().tagManager.fetch(checkedName);

        if (tag === null) {
            return null;
        } else if (tag.isAlias) {
            tag = await getClient().tagManager.fetchAlias(tag, aliasOriginal);
        }

        const data = tag.getData();
        return new ExternalCopy(data).copyInto({ release: true });
    },

    findTags: async query => {
        const tags = await getClient().tagManager.search(query);
        return new ExternalCopy(tags).copyInto({ release: true });
    },

    dumpTags: async (full = false) => {
        const tags = full
            ? await ArrayUtil.fromAsync(getClient().tagManager.fullDump(), tag => tag.getData())
            : await getClient().tagManager.dump();

        return new ExternalCopy(tags).copyInto({ release: true });
    },

    fetchMessage: async (userId, defaultId, channelId, msgId) => {
        if (channelId == null) {
            channelId = defaultId;
        }

        if (channelId == null) {
            return null;
        }

        let msg = await getClient().fetchMessage(channelId, msgId, {
            user_id: userId,
            checkAccess: true
        });

        if (msg === null) {
            return null;
        }

        msg = new FakeMsg(msg).fixedMsg;
        return new ExternalCopy(msg).copyInto({ release: true });
    },

    fetchMessages: async (userId, defaultId, channelId, fetchOptions) => {
        if (channelId == null) {
            channelId = defaultId;
        }

        if (channelId == null) {
            return null;
        }

        let msgs = await getClient().fetchMessages(
            channelId,
            {
                user_id: userId,
                checkAccess: true
            },
            fetchOptions
        );

        if (msgs === null && defaultId != null && channelId !== defaultId) {
            msgs = await getClient().fetchMessages(
                defaultId,
                {
                    user_id: userId,
                    checkAccess: true
                },
                {
                    before: channelId
                }
            );
        }

        if (msgs === null) {
            return null;
        }

        msgs = msgs.map(msg => new FakeMsg(msg).fixedMsg);
        return new ExternalCopy(msgs).copyInto({ release: true });
    },

    findUserById: async (id, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const live = options.live ?? true,
            onlyMembers = options.onlyMembers ?? false,
            searchMembers = options.searchMembers ?? onlyMembers;

        const record = await getClient().userManager.getUser(id, {
            guildId: options.guildId,
            window: options.window,
            live,
            onlyMembers,
            searchMembers
        });

        if (record === null) {
            return null;
        }

        const user = new FakeUser(record).fixedUser;
        return new ExternalCopy(user).copyInto({ release: true });
    },

    findUsers: async (query, options) => {
        options = ObjectUtil.guaranteeObject(options, "guildId");

        const { matches } = await getClient().userManager.search(query, {
            guildId: options.guildId,
            limit: options.limit,
            window: options.window,
            searchMembers: options.searchMembers,
            onlyMembers: options.onlyMembers,
            live: options.live
        });

        const users = matches.map(record => new FakeUser(record).fixedUser);
        return new ExternalCopy(users).copyInto({ release: true });
    },

    prepareExecuteTag: async (name, args) => {
        const fetched = await getClient().tagManager.fetch(name);

        if (fetched === null) {
            return null;
        }

        const { tag, type } = await getClient().tagManager.resolveExecutionTag(fetched);

        if (type === "fake") {
            throw new VMError(`Cannot execute fake tag "${tag.name}" synchronously; use util.executeTagSafe`);
        }

        if (Array.isArray(args)) {
            args = args.join(" ");
        } else if (args != null) {
            args = String(args);
        }

        const evalArgs = ArrayUtil.compactStrings([args, tag.args]).join(" ");

        const isScript = type !== TagTypes.defaults.type,
            body = isScript ? transpileScript(tag.body, { language: tag.getScriptLanguage() }) : tag.body;

        return new ExternalCopy({
            args: Util.empty(evalArgs) ? undefined : evalArgs,
            body,
            isScript,
            name: tag.name
        }).copyInto({ release: true });
    },

    executeTagSafeRef: async (context, msg, name, args) => {
        const tag = await getClient().tagManager.fetch(name);

        if (tag === null) {
            throw new VMError(`Tag ${name} doesn't exist`);
        }

        if (Array.isArray(args)) {
            args = args.join(" ");
        } else if (args != null) {
            args = String(args);
        }

        return await getClient().tagManager.execute(tag, args, { msg }, { context });
    },

    /* eslint-disable */
    executeTag: (name, args) => {
        const options = {
            arguments: {
                copy: true
            }
        };

        const tag = $0.applySyncPromise(undefined, [name, args], options);

        if (tag === null) {
            throw new Error(`Tag ${name} doesn't exist`);
        } else if (!tag.isScript) {
            return tag.body;
        }

        const oldTag = globalThis.tag,
            newTag = {
                name: tag.name,
                args: tag.args
            };

        try {
            globalThis.tag = newTag;
            return Function("code", "return eval(code);")(tag.body);
        } finally {
            globalThis.tag = oldTag;
        }
    },

    executeTagSafe: async (name, args) => {
        const options = {
            arguments: {
                copy: true
            }
        };

        return $0.applySyncPromise(undefined, [name, args], options);
    }
    /* eslint-enable */
});

export default FakeUtil;
