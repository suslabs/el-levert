import { getClient } from "../../../LevertClient.js";

import Util from "../../Util.js";
import TypeTester from "../../TypeTester.js";
import ObjectUtil from "../../ObjectUtil.js";
import DiscordUtil from "../../DiscordUtil.js";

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

async function fetchDiscordMessage(channelId, messageId) {
    const client = getClient();

    if (client === null || !Util.nonemptyString(channelId)) {
        return null;
    }

    try {
        return await client.fetchMessage(channelId, messageId);
    } catch {
        return null;
    }
}

async function resolveReferencedMessage(msg) {
    const refId = msg.reference?.messageId;

    if (!Util.nonemptyString(refId)) {
        return null;
    }

    const cached = msg.channel?.messages.cache.get(refId);
    return cached ?? (await fetchDiscordMessage(msg.channelId, refId));
}

async function resolveMessageFromUrl(text) {
    if (!Util.nonemptyString(text)) {
        return null;
    }

    const match = Util.first(DiscordUtil.findMessageUrls(text));
    return typeof match === "undefined" ? null : await fetchDiscordMessage(match.ch_id, match.msg_id);
}

async function unembed(input, args, msg, options) {
    options = ObjectUtil.guaranteeObject(options);

    const { embedOptions } = options;

    const embedded = stringifyEmbeds(extractEmbeds(ObjectUtil.parseJson(input, input)), embedOptions);

    if (!Util.empty(embedded)) {
        return embedded;
    }

    const urlText = Util.nonemptyString(args) ? args : typeof input === "string" ? input : "",
        urlMsg = await resolveMessageFromUrl(urlText);

    const linked = stringifyEmbeds(urlMsg?.embeds, embedOptions);

    if (!Util.empty(linked)) {
        return linked;
    }

    if (msg != null) {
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

function parseLineCount(args, defaultCount = 10) {
    if (typeof args === "number") {
        return Number.isFinite(args) && args >= 0 ? Math.floor(args) : defaultCount;
    } else if (typeof args !== "string" || Util.empty(args.trim())) {
        return defaultCount;
    }

    const match = args.match(/(?:-n\s+)?(\d+)/i);

    if (match === null) {
        return defaultCount;
    }

    const parsed = parseInt(match[1], 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : defaultCount;
}

function head(input, args) {
    const lines = String(input ?? "").split(/\r?\n/),
        n = parseLineCount(args, 10);

    return lines.slice(0, n).join("\n");
}

function tail(input, args) {
    const lines = String(input ?? "").split(/\r?\n/),
        n = parseLineCount(args, 10);

    return lines.slice(-n).join("\n");
}

const StreamOperators = Object.freeze([
    {
        name: "echo",
        execute: echo
    },
    {
        name: "unembed",
        execute: unembed
    },
    {
        name: "unescape",
        execute: unescape
    },
    {
        name: "trim",
        execute: trim
    },
    {
        name: "lower",
        execute: lower
    },
    {
        name: "upper",
        execute: upper
    },
    {
        name: "head",
        execute: head
    },
    {
        name: "tail",
        execute: tail
    }
]);

export default StreamOperators;
