import { ChannelType } from "discord.js";

import Handler from "../Handler.js";
import ReactionTracker from "./tracker/ReactionTracker.js";

import { getClient, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";
import normalizeText from "../../util/misc/normalizeText.js";

function getEmoji(reactList) {
    return Util.single(reactList) ? Util.first(reactList) : Util.randomElement(reactList);
}

function getReactionEmoji(reaction) {
    if (reaction == null) {
        return null;
    }

    if (typeof reaction === "string") {
        return reaction;
    }

    const emoji = reaction.emoji ?? reaction;

    if (typeof emoji === "string") {
        return emoji;
    } else if (Util.nonemptyString(emoji.name)) {
        return emoji.id == null ? emoji.name : `${emoji.name}:${emoji.id}`;
    } else if (Util.nonemptyString(emoji.id)) {
        return emoji.id;
    } else {
        return null;
    }
}

class ReactionHandler extends Handler {
    static $name = "reactionHandler";
    static priority = -1;
    static handlesMessages = true;

    static emojiEyeChars = ":;=8xX";
    static emojiNoseChars = "-^'oO*";

    static trackLimit = 20;

    constructor(enabled) {
        super(enabled);

        this.multipleReacts = getClient().reactions.multipleReacts ?? false;

        this.reactionTracker = new ReactionTracker(this.constructor.trackLimit);
    }

    load() {
        this._setWords();
        this._setParens();
    }

    unload() {
        this.reactionTracker.clear();
    }

    async execute(msg) {
        if (msg.channel.type === ChannelType.DM) {
            return false;
        }

        Benchmark.startTiming("reaction_execute");

        let reacted = false;

        try {
            const plan = this._getReactionPlan(msg.content);

            if (!Util.empty(plan.words)) {
                ReactionHandler._logWordsUsage(msg, plan.words);
            }

            if (plan.parens.total > 0) {
                ReactionHandler._logParensUsage(msg, plan.parens);
            }

            reacted = await this._reactWithPlan(msg, plan);
            return reacted;
        } finally {
            if (reacted) {
                ReactionHandler._logReactTime("reaction_execute");
            } else {
                Benchmark.stopTiming("reaction_execute", null);
            }
        }
    }

    async resubmit(msg) {
        if (msg.channel.type === ChannelType.DM) {
            return false;
        }

        Benchmark.startTiming("reaction_resubmit");

        let reacted = false;

        try {
            const plan = this._getReactionPlan(msg.content),
                diff = this._getReactionDiff(msg, plan.emojis);

            if (!Util.empty(diff.added)) {
                const addedSet = new Set(diff.added),
                    addedWords = plan.sources.words.filter(emoji => addedSet.has(emoji)),
                    addedParens = plan.sources.parens.filter(emoji => addedSet.has(emoji));

                if (!Util.empty(addedWords)) {
                    ReactionHandler._logWordsUsage(msg, plan.words);
                }

                if (!Util.empty(addedParens)) {
                    ReactionHandler._logParensUsage(msg, plan.parens);
                }
            }

            reacted = await this._reactWithDiff(msg, diff);
            return reacted;
        } finally {
            if (reacted) {
                ReactionHandler._logReactTime("reaction_resubmit");
            } else {
                Benchmark.stopTiming("reaction_resubmit", null);
            }
        }
    }

    async react(msg, emoji) {
        if (emoji == null) {
            return;
        }

        const react = await msg.react(emoji);
        this.reactionTracker.addReaction(msg, react);
    }

    async delete(msg) {
        ReactionHandler._logRemove(msg);
        Benchmark.startTiming("reaction_remove");

        try {
            const botId = getClient().botId;
            return await this.reactionTracker.deleteWithCallback(msg, "reaction", react => react.users.remove(botId));
        } finally {
            ReactionHandler._logRemoveTime("reaction_remove");
        }
    }

    static _faceRegex = (() => {
        const [symChars, letChars] = ArrayUtil.split(Util.splitChars(this.emojiEyeChars), c => /[a-zA-Z]/.test(c)),
            symEscaped = RegexUtil.escapeCharClass(symChars.join("")),
            letEscaped = RegexUtil.escapeCharClass(letChars.join(""));

        const noseEscaped = RegexUtil.escapeCharClass(this.emojiNoseChars);

        return new RegExp(
            `(?:[<>]?[${symEscaped}]|(?<!\\w)[${letEscaped}])[${noseEscaped}]?[()]+|[()]+[${noseEscaped}]?(?:[${symEscaped}]>?|[${letEscaped}](?!\\w))`,
            "g"
        );
    })();

    static _logParensUsage(msg, parens) {
        const s = Util.s(parens.total, "e", "i");
        getLogger().info(
            `Reacting with ${parens.total} parenthes${s}s to message sent by ${ReactionHandler._formatMessageOrigin(msg)}.`
        );
    }

    static _logWordsUsage(msg, words) {
        getLogger().info(
            `Reacting to word(s): "${words.join('", "')}" sent by ${ReactionHandler._formatMessageOrigin(msg)}.`
        );
    }

    static _logReactTime(key) {
        if (!getLogger().isDebugEnabled()) {
            Benchmark.stopTiming(key, null);
            return;
        }

        const elapsed = Benchmark.stopTiming(key, false);
        getLogger().debug(`Reacting took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logRemove(msg) {
        if (!getLogger().isDebugEnabled()) {
            return;
        }

        getLogger().debug(
            `Removing reactions from message ${msg.id} sent by ${ReactionHandler._formatMessageOrigin(msg)}.`
        );
    }

    static _logRemoveTime(key) {
        if (!getLogger().isDebugEnabled()) {
            Benchmark.stopTiming(key, null);
            return;
        }

        const elapsed = Benchmark.stopTiming(key, false);
        getLogger().debug(`Removing reactions took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _getReactMap(funnyWords) {
        const reactMap = new Map();

        for (const elem of funnyWords) {
            const words = ArrayUtil.compactStrings(elem.word ?? elem.words).map(word => normalizeText(word).trim()),
                emojis = ArrayUtil.compactStrings(elem.emoji ?? elem.emojis);

            if (Util.empty(words) || Util.empty(emojis)) {
                continue;
            }

            for (const word of words) {
                if (Util.nonemptyString(word)) {
                    reactMap.set(word, emojis);
                }
            }
        }

        return reactMap;
    }

    _setWords() {
        this.funnyWords = getClient().reactions.funnyWords;

        this._reactMap = ReactionHandler._getReactMap(this.funnyWords);
        this._wordList = [...this._reactMap.keys()];
        this._wordRegex = RegexUtil.getWordRegex(this._wordList);
    }

    _setParens() {
        const parens = getClient().reactions.parens;

        const left = ArrayUtil.compactStrings(parens?.left),
            right = ArrayUtil.compactStrings(parens?.right);

        this.enableParens = !Util.empty(left) || !Util.empty(right);
        this.parens = { left, right };
    }

    _getWordMatches(str) {
        if (this._wordRegex === null) {
            return [];
        }

        const seenWords = new Set(),
            matches = [];

        str = normalizeText(str);

        for (const match of str.matchAll(this._wordRegex)) {
            const word = Util.first(match);

            if (!this.multipleReacts && seenWords.has(word)) {
                continue;
            }

            seenWords.add(word);
            matches.push({
                index: match.index,
                word,
                emojis: this._reactMap.get(word)
            });
        }

        return matches;
    }

    _getParenReactionInfo(str) {
        const info = {
            left: 0,
            right: 0,
            total: 0,
            hits: []
        };

        if (!this.enableParens || (!str.includes("(") && !str.includes(")"))) {
            return info;
        }

        const clean = str.replace(ReactionHandler._faceRegex, match => match.replace(/[()]/g, " "));

        const unmatchedLeft = [],
            unmatchedRight = [];

        for (let i = 0; i < clean.length; i++) {
            const char = clean[i];

            if (char === "(") {
                unmatchedLeft.push(i);
            } else if (char === ")") {
                if (!Util.empty(unmatchedLeft)) {
                    unmatchedLeft.pop();
                } else {
                    unmatchedRight.push(i);
                }
            }
        }

        info.left = Util.clamp(unmatchedLeft.length, 0, this.parens.right.length);
        info.right = Util.clamp(unmatchedRight.length, 0, this.parens.left.length);
        info.total = info.left + info.right;

        for (const [i, emoji] of this.parens.left.slice(0, info.right).entries()) {
            info.hits.push({
                index: unmatchedRight[i],
                emoji
            });
        }

        for (const [i, emoji] of this.parens.right.slice(0, info.left).entries()) {
            info.hits.push({
                index: unmatchedLeft[i],
                emoji
            });
        }

        return info;
    }

    _getReactionPlan(content) {
        const visibleContent = DiscordUtil.maskCodeblocks(content);

        const wordMatches = this._getWordMatches(visibleContent),
            parens = this._getParenReactionInfo(visibleContent);

        const planned = [],
            wordEmojis = [],
            parenEmojis = [];

        for (const match of wordMatches) {
            const emoji = getEmoji(match.emojis);

            if (emoji != null) {
                wordEmojis.push(emoji);
                planned.push({ index: match.index, emoji });
            }
        }

        for (const hit of parens.hits) {
            if (hit.emoji != null) {
                parenEmojis.push(hit.emoji);
                planned.push(hit);
            }
        }

        planned.sort((a, b) => a.index - b.index);

        const rawEmojis = planned.map(item => item.emoji),
            emojis = ArrayUtil.unique(rawEmojis);

        return {
            emojis,
            words: ArrayUtil.unique(wordMatches.map(match => match.word)),
            parens: {
                left: parens.left,
                right: parens.right,
                total: parens.total
            },
            sources: {
                words: ArrayUtil.unique(wordEmojis),
                parens: ArrayUtil.unique(parenEmojis)
            }
        };
    }

    _getTrackedReactions(msg) {
        return this.reactionTracker.getData(msg).reactions;
    }

    _getReactionDiff(msg, nextEmojis) {
        const trackedReactions = this._getTrackedReactions(msg),
            { removed, added } = ArrayUtil.diff(trackedReactions, nextEmojis, getReactionEmoji);

        return {
            removed,
            added
        };
    }

    async _reactWithPlan(msg, plan) {
        if (Util.empty(plan.emojis)) {
            return false;
        }

        const results = await Promise.allSettled(plan.emojis.map(emoji => this.react(msg, emoji)));

        for (const result of results) {
            if (result.status === "rejected") {
                getLogger().error("Failed to react to message:", result.reason);
            }
        }

        return true;
    }

    async _reactWithDiff(msg, diff) {
        const hasRemoved = !Util.empty(diff.removed),
            hasAdded = !Util.empty(diff.added);

        if (!hasRemoved && !hasAdded) {
            return false;
        }

        if (hasRemoved) {
            ReactionHandler._logRemove(msg);
            Benchmark.startTiming("reaction_diff_remove");

            try {
                const botId = getClient().botId;

                await Promise.all(
                    diff.removed.map(async reaction => {
                        try {
                            await reaction.users.remove(botId);
                            this.reactionTracker.deleteReaction(msg, reaction);
                        } catch (err) {
                            getLogger().error("Failed to remove reaction from message:", err);
                        }
                    })
                );
            } finally {
                ReactionHandler._logRemoveTime("reaction_diff_remove");
            }
        }

        if (hasAdded) {
            await this._reactWithPlan(msg, { emojis: diff.added });
        }

        return true;
    }
}

export default ReactionHandler;
