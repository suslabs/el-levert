import RegexOperators from "./operators/regexOperators.js";
import LineOperators from "./operators/lineOperators.js";
import DataOperators from "./operators/dataOperators.js";

import { getClient } from "../../../LevertClient.js";

import Util from "../../Util.js";
import TypeTester from "../../TypeTester.js";
import ObjectUtil from "../../ObjectUtil.js";
import DiscordUtil from "../../DiscordUtil.js";
import { isErrorCode } from "../../discord/ErrorCodes.js";

function echo(input, args) {
    if (typeof args === "string" && !Util.empty(args)) {
        if (args.includes("$") && input != null && !Util.empty(String(input))) {
            return args.replaceAll("$", String(input)).trim();
        }

        return args;
    }

    if (input != null && !Util.empty(String(input))) {
        return String(input);
    }

    return String(args ?? "");
}

function extractEmbeds(target) {
    if (Array.isArray(target)) {
        return target;
    }

    if (TypeTester.isObject(target)) {
        if (Array.isArray(target.embeds) && !Util.empty(target.embeds)) {
            return target.embeds;
        }

        return [target];
    }

    return [];
}

function stringifyEmbeds(embeds, options) {
    if (!Array.isArray(embeds) || Util.empty(embeds)) {
        return "";
    }

    const embedOptions = {
        urls: false,
        ...options
    };

    return embeds
        .map(embed => DiscordUtil.stringifyEmbed(embed, embedOptions))
        .filter(str => !Util.empty(str))
        .join("\n\n");
}

async function fetchDiscordMessage(channelId, messageId, userId) {
    try {
        return await getClient().fetchMessage(channelId, messageId, { checkAccess: true, user_id: userId });
    } catch (err) {
        if (isErrorCode("messageInaccessible", err)) {
            return null;
        }

        throw err;
    }
}

async function resolveReferencedMessage(msg) {
    const refId = msg.reference?.messageId;

    if (!Util.nonemptyString(refId)) {
        return null;
    }

    const cached = msg.channel?.messages.cache.get(refId);
    return cached ?? (await fetchDiscordMessage(msg.channelId, refId, msg.author.id));
}

async function resolveMessageFromUrl(text, msg) {
    if (msg === null || !Util.nonemptyString(text)) {
        return null;
    }

    const match = Util.first(DiscordUtil.findMessageUrls(text));
    return typeof match === "undefined" ? null : await fetchDiscordMessage(match.ch_id, match.msg_id, msg.author.id);
}

async function unembed(input, args, msg = null, options) {
    options = ObjectUtil.guaranteeObject(options);

    const embedOptions = options.embedOptions;

    const data = ObjectUtil.parseJson(input, input),
        embeds = extractEmbeds(data),
        embedded = stringifyEmbeds(embeds, embedOptions);

    if (!Util.empty(embedded)) {
        return embedded;
    }

    let urlText = "";

    if (Util.nonemptyString(args)) {
        urlText = args;
    } else if (typeof input === "string") {
        urlText = input;
    }

    const urlMsg = await resolveMessageFromUrl(urlText, msg);

    const linked = stringifyEmbeds(urlMsg?.embeds, embedOptions);

    if (!Util.empty(linked)) {
        return linked;
    }

    if (msg !== null) {
        let embeds = msg.embeds;

        if (Util.empty(embeds)) {
            const refMsg = await resolveReferencedMessage(msg);
            embeds = refMsg?.embeds;
        }

        const result = stringifyEmbeds(embeds, embedOptions);

        if (!Util.empty(result)) {
            return result;
        }
    }

    if (typeof input === "string" && (Util.validUrl(input.trim()) || !Util.empty(DiscordUtil.findMessageUrls(input)))) {
        return "";
    }

    return String(input ?? "");
}

function unescape(input) {
    return String(input ?? "").replace(/\\([\s\S])/g, "$1");
}

function trim(input) {
    return String(input ?? "").trim();
}

function lower(input) {
    return String(input ?? "").toLowerCase();
}

function upper(input) {
    return String(input ?? "").toUpperCase();
}

function parseLineCount(args) {
    const defaultCount = 10;

    if (typeof args === "number") {
        return Number.isFinite(args) && args >= 0 ? Math.floor(args) : defaultCount;
    } else if (typeof args !== "string") {
        return defaultCount;
    }

    const match = args.trim().match(/^(?:-n\s+)?(\d+)$/i);

    if (match === null) {
        return defaultCount;
    }

    const count = Number(match[1]);
    return Number.isFinite(count) ? count : defaultCount;
}

function head(input, args) {
    const lines = String(input ?? "").split(/\r?\n/),
        n = parseLineCount(args);

    return lines.slice(0, n).join("\n");
}

function tail(input, args) {
    const n = parseLineCount(args);

    if (n === 0) {
        return "";
    }

    const lines = String(input ?? "").split(/\r?\n/);
    return lines.slice(-n).join("\n");
}

const StreamOperators = Object.freeze([
    {
        name: "echo",
        execute: echo,
        argsAsInput: true,
        usage: "echo [text]",
        description: "Output args or input ($)."
    },
    {
        name: "unembed",
        execute: unembed,
        argsAsInput: true,
        usage: "unembed [url]",
        description: "Extract embed text."
    },
    {
        name: "unescape",
        execute: unescape,
        argsAsInput: true,
        usage: "unescape",
        description: "Strip escape backslashes."
    },
    {
        name: "trim",
        execute: trim,
        argsAsInput: true,
        usage: "trim",
        description: "Trim whitespace."
    },
    {
        name: "lower",
        execute: lower,
        argsAsInput: true,
        usage: "lower",
        description: "Lowercase text."
    },
    {
        name: "upper",
        execute: upper,
        argsAsInput: true,
        usage: "upper",
        description: "Uppercase text."
    },
    {
        name: "head",
        execute: head,
        argsAsInput: false,
        usage: "head [n|-n count]",
        description: "First n lines (default 10)."
    },
    {
        name: "tail",
        execute: tail,
        argsAsInput: false,
        usage: "tail [n|-n count]",
        description: "Last n lines (default 10)."
    },
    ...RegexOperators,
    ...LineOperators,
    ...DataOperators
]);

export default StreamOperators;
