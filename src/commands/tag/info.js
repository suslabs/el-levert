import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import {
    fmt,
    bold,
    code,
    codeBlock,
    configEmoji,
    italic,
    join,
    keyValues,
    number,
    size
} from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

function formatInfo(tag, info) {
    const hops = join(tag.formatHops().map(italic), " -> "),
        aliasName = tag.isAlias ? tag.formatAliasName() : info.aliasName;

    const body = info.isScript && !Util.empty(tag.body) ? codeBlock(info.body, tag.getCodeBlockLanguage()) : info.body;

    const args = Util.empty(tag.args) ? info.args : code(info.args);

    const fields = [
        ["Hops", hops],
        ["Is alias", info.isAlias],
        ["Name", italic(tag.formatName())],
        ["Alias name", aliasName],
        ["Body", body],
        ["Size", size(info.size * Util.dataBytes.kilobyte, { unit: "kilobyte", short: true, digits: 2 })],
        ["Uses", number(info.uses)],
        ["Is script", info.isScript],
        ["Is binary", info.isBinary],
        ["Is hidden", info.isHidden],
        ["Owner", fmt`${info.owner} (${code(info.ownerId)})`],
        ["Args", args],
        ["Registered", tag.formatTime("registered")],
        ["Last edited", tag.formatTime("lastEdited")],
        ["Registered timestamp", info.registeredTimestamp],
        ["Last edited timestamp", info.lastEditedTimestamp],
        ["Type", info.type]
    ];

    if (info.isScript) {
        fields.push(["Language", info.language ?? "none"]);
    }

    fields.push(["Version", info.version], ["Raw type", tag.type.toHex()]);
    return keyValues(fields, { boldLabels: true });
}

class TagInfoCommand {
    static info = {
        name: "info",
        aliases: ["data"],
        parent: "tag",
        subcommand: true,
        allowed: "mod",
        args: "<name> [default|json|raw]",
        description:
            "Displays stored database metadata, type flags, ownership, and byte size for a tag. Moderator-only diagnostic tool for inspecting tag properties.",
        usage: "- <name>: Target tag to inspect.\n- [default|json|raw]: Output mode (default: embed/text, json: formatted json, raw: stored db record).",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "infoType",
                kind: "positional",
                index: 1,
                type: {
                    name: "enum",
                    values: ["default", "json", "raw"]
                },
                lowercase: true
            }
        ]
    };

    async handler(ctx) {
        const modeRes = ctx.arg("infoType", { validate: true });

        if (!modeRes.valid) {
            return fmt`${configEmoji("warn")} Invalid info mode: ${code(modeRes.input)}.`;
        }

        const mode = modeRes.value ?? "default";

        let t_name = ctx.arg("tagName");

        {
            const err = this.parentCmd.checkCommand(t_name);

            if (err !== null) {
                return err;
            }
        }

        {
            let err;
            [t_name, err] = getClient().tagManager.checkName(t_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const tag = await getClient().tagManager.fetch(t_name);

        if (tag === null) {
            return fmt`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
        }

        const header = fmt`${configEmoji("info")} Tag info for ${bold(t_name)}:`;

        if (mode === "default") {
            const info = await tag.getInfo(false),
                desc = formatInfo(tag, info);

            const view = ReplyView.withEmbed(header, { description: desc }),
                inspected = getClient().replyDelivery.renderer.inspectEmbeds(view);

            if (inspected.oversized) {
                const plainText = desc.render(false);

                return {
                    content: header,
                    ...DiscordUtil.getFileAttach(plainText, "tag_info.txt")
                };
            }

            return inspected.view;
        }

        const raw = mode === "raw";

        const info = await tag.getInfo(raw),
            infoJson = JSON.stringify(info, undefined, 4);

        const outCharLimit = getClient().replyDelivery.renderer.getLimits(true).content.chars;

        if (infoJson.length + 10 > outCharLimit) {
            return {
                content: header,
                ...DiscordUtil.getFileAttach(infoJson, "info.json")
            };
        }

        const output = codeBlock(infoJson, "json");
        return fmt`${header}\n${output}`;
    }
}

export default TagInfoCommand;
