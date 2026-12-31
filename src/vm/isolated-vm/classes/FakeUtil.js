import ivm from "isolated-vm";
const { ExternalCopy } = ivm;

import FakeMsg from "./FakeMsg.js";
import FakeUser from "./FakeUser.js";

import { VMErrors } from "../VMErrors.js";

import { getClient, getConfig } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";

import VMError from "../../../errors/VMError.js";

const FakeUtil = Object.freeze({
    getInfo: _ => ({
        version: getClient().version,
        env: `${getConfig().botName} ${getClient().version}`,

        timeLimit: getClient().tagVM.timeLimit,
        inspectorEnabled: getClient().tagVM.enableInspector,

        outCharLimit: getClient().tagVM.outCharLimit,
        outLineLimit: getClient().tagVM.outLineLimit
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

        const [, err] = getClient().tagManager.checkName(name, false);

        if (err !== null) {
            return null;
        }

        let tag = await getClient().tagManager.fetch(name);

        if (tag === null) {
            return null;
        } else if (tag.isAlias) {
            tag = await getClient().tagManager.fetchAlias(tag, aliasOriginal);
        }

        const data = tag.getData();
        return new ExternalCopy(data).copyInto();
    },

    findTags: async query => {
        const tags = await getClient().tagManager.search(query);
        return new ExternalCopy(tags).copyInto();
    },

    dumpTags: async (full = false) => {
        const tags = full
            ? await ArrayUtil.fromAsync(getClient().tagManager.fullDump(), tag => tag.getData())
            : await getClient().tagManager.dump();

        return new ExternalCopy(tags).copyInto();
    },

    fetchMessage: async (user_id, default_id, ch_id, msg_id) => {
        if (ch_id == null) {
            ch_id = default_id;
        }

        let msg = await getClient().fetchMessage(ch_id, msg_id, {
            user_id,
            checkAccess: true
        });

        if (msg === null) {
            return null;
        }

        msg = new FakeMsg(msg).fixedMsg;
        return new ExternalCopy(msg).copyInto();
    },

    fetchMessages: async (user_id, default_id, ch_id, fetchOptions) => {
        if (ch_id == null) {
            ch_id = default_id;
        }

        let msgs = await getClient().fetchMessages(
            ch_id,
            {
                user_id,
                checkAccess: true
            },
            fetchOptions
        );

        if (msgs === null) {
            const before_id = ch_id;

            msgs = await getClient().fetchMessages(
                default_id,
                {
                    user_id,
                    checkAccess: true
                },
                {
                    before: before_id
                }
            );
        }

        if (msgs === null) {
            return null;
        }

        msgs = msgs.map(msg => new FakeMsg(msg).fixedMsg);
        return new ExternalCopy(msgs).copyInto();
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
        return new ExternalCopy(user).copyInto();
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
        return new ExternalCopy(users).copyInto();
    },

    prepareExecuteTag: async (name, args) => {
        const tag = await getClient().tagManager.fetch(name);

        if (tag === null) {
            return null;
        }

        let evalArgs = tag.args ?? "";
        if (args != null) {
            args = Array.isArray(args) ? args.join(" ") : String(args);
            evalArgs = args + " " + evalArgs;
        }

        return new ExternalCopy({
            args: Util.empty(evalArgs) ? undefined : evalArgs,
            body: tag.body,
            isScript: tag.isScript,
            name: tag.name
        }).copyInto();
    },

    executeTagSafeRef: async (context, msg, name, args) => {
        const tag = await getClient().tagManager.fetch(name);

        if (tag === null) {
            // eslint-disable-next-line no-restricted-syntax
            throw new Error(`Tag ${name} doesn't exist`);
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
            // eslint-disable-next-line no-restricted-syntax
            throw new Error(`Tag ${name} doesn't exist`);
        } else if (!tag.isScript) {
            return tag.body;
        }

        const oldTag = globalThis.tag,
            newTag = {
                name,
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

        const tag = await $0.applySyncPromise(undefined, [name, args], options);

        if (tag === null) {
            // eslint-disable-next-line no-restricted-syntax
            throw new Error(`Tag ${name} doesn't exist`);
        }

        return await $1.applySyncPromise(undefined, [name, tag.args], options);
    }
    /* eslint-enable */
});

export default FakeUtil;
