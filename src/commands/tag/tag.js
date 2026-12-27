import FakeTagRegistry from "../../managers/database/FakeTagRegistry.js";
import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import Tag from "../../structures/tag/Tag.js";
import ReplyResult from "../../structures/command/ReplyResult.js";
import InspectorLaunchView from "../../structures/views/InspectorLaunchView.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";
import { TagTypes } from "../../structures/tag/TagTypes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, join, underline } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import EmulationCommandUtil from "../../util/commands/EmulationCommandUtil.js";

const dummyMsg = {
    attachments: new Map()
};

function formatTagType(tag) {
    if (tag.isBinary) {
        return "binary tag";
    } else if (tag.isScript) {
        return "script tag";
    } else {
        return "tag";
    }
}

function formatNonDebuggableTag(tag, type) {
    let label;

    switch (type) {
        case "fake":
            label = "command tag";
            break;
        case TagTypes.defaults.type:
            label = "text tag";
            break;
        default:
            label = `${type} tag`;
            break;
    }

    return fmt`${configEmoji("warn")} Can't debug ${bold(tag.name)}: only ${code("ivm")} script tags support the inspector (got ${code(label)}).`;
}

async function getPreview(out, msg) {
    let preview = null;

    try {
        preview = await getClient().previewHandler.generatePreview(msg, out);
    } catch (err) {
        getLogger().error("Preview gen failed:", err);
    }

    if (preview === null) {
        return out;
    }

    const previewMsg = { embeds: [preview] },
        cleanOut = getClient().previewHandler.removeLink(out);

    if (!Util.empty(cleanOut)) {
        previewMsg.content = cleanOut;
    }

    return previewMsg;
}

class TagCommand {
    static info = {
        name: "tag",
        aliases: ["t"],
        args: "<name> [args]",
        description:
            "Create, manage, and execute tags and scripts. When called with a tag name, executes the tag and passes any additional text as arguments.",
        usage: "- <name>: Name of the tag to execute.\n- [args]: Optional arguments passed to the tag.",
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "tagArgs",
                kind: "rest"
            }
        ],
        subcommands: [
            "add",
            "alias",
            "aliases",
            "audit",
            "audit_clear",
            "chown",
            "count",
            "delete",
            "dump",
            "edit",
            "fullsearch",
            "hide",
            "info",
            "leaderboard",
            "list",
            "owner",
            "quota",
            "random",
            "raw",
            "revert",
            "rename",
            "search",
            "set_type",
            "stream",
            "unhide",
            "uses"
        ]
    };

    static sourceLabels = Object.freeze({
        attachedImage: "using the attached image",
        fromReply: "from replied message"
    });

    attachmentWarning = bold(
        "Heads-up! Discord-hosted images disappear if the original message that provided them is deleted."
    );

    localFileWarning = bold("Heads-up! Tag content was loaded from a local file.");

    matchesSubcmd(name, checkAliases = true) {
        return this.getSubcmdNames(checkAliases).includes(name) || FakeTagRegistry.has(name);
    }

    canUseFilePath(ctx) {
        return getClient().permManager.isOwner(ctx.author.id);
    }

    async parseBase(t_args, contextOrMsg, options) {
        options = ObjectUtil.guaranteeObject(options);

        const [t_type, t_body] = PositionalCommandReader.split(t_args, {
            lowercase: true
        });

        let msg = contextOrMsg?.msg ?? contextOrMsg ?? dummyMsg,
            replyMsg = contextOrMsg?.replyMsg ?? options.replyMsg ?? null;

        let type = null;

        switch (t_type) {
            case "script":
                type = TagTypes.defaults.scriptType;
                break;
            case "binary":
                type = "binary";
                break;
            default:
                type = TagTypes.types.validScript.has(t_type) ? t_type : null;
        }

        let body = type === null ? t_args : t_body,
            fromReply = false;

        if (Util.empty(body) && Util.empty(msg.attachments) && replyMsg !== null) {
            msg = replyMsg;
            body = msg.content ?? "";
            fromReply = true;
        }

        const hasAttachments = !Util.empty(msg.attachments);

        if (Util.empty(body) && !hasAttachments) {
            return {
                body: null,
                meta: null,
                attachment: false,
                attachedImage: false,
                fromReply: false,
                localFile: false,
                err: fmt`${configEmoji("warn")} Tag body is empty.`
            };
        }

        let parsed,
            downloaded = null,
            isLocalFile = false;

        try {
            downloaded = await getClient().tagManager.downloadBody(hasAttachments ? t_args : body, msg, "tag");
        } catch (err) {
            getLogger().error(err);

            if (err.name === "TagError") {
                return {
                    body: null,
                    meta: null,
                    attachment: false,
                    attachedImage: false,
                    fromReply: false,
                    localFile: false,
                    err: fmt`${configEmoji("warn")} ${err.message}.`
                };
            } else {
                return {
                    body: null,
                    meta: null,
                    attachment: false,
                    attachedImage: false,
                    fromReply: false,
                    localFile: false,
                    err: DiscordUtil.formatErrorEmbed(
                        fmt`${configEmoji("error")} Downloading attachment failed:`,
                        err,
                        {
                            charLimit: getConfig().errorCharLimit
                        }
                    )
                };
            }
        }

        if (downloaded !== null) {
            parsed = {
                ...downloaded,
                meta: Tag.getParsedMeta(downloaded, type)
            };
        } else {
            const parsedBody = options.allowFilePath
                ? await EmulationCommandUtil.resolveGuessedPathBody(body, {
                      name: "tag body"
                  })
                : {
                      body,
                      err: null,
                      guessedPath: false
                  };

            if (parsedBody.err !== null) {
                return {
                    body: null,
                    meta: null,
                    attachment: false,
                    attachedImage: false,
                    fromReply: false,
                    localFile: false,
                    err: fmt`${configEmoji(parsedBody.err.level)} ${parsedBody.err.message}.`
                };
            }

            if (parsedBody.guessedPath) {
                isLocalFile = true;
                parsed = {
                    body: parsedBody.body,
                    meta: Tag.getParsedMeta(parsedBody, type)
                };
            } else {
                parsed = Tag.parseTagBody(parsedBody.body, type);
            }
        }

        const attachment = downloaded !== null ? !downloaded.isFile : DiscordUtil.hasAttachmentUrls(parsed.body),
            attachedImage = hasAttachments && attachment;

        return {
            body: parsed.body,
            meta: parsed.meta,
            attachment,
            attachedImage,
            fromReply,
            localFile: isLocalFile,
            err: null
        };
    }

    checkCommand(name) {
        if (this.matchesSubcmd(name)) {
            return fmt`${configEmoji("invalid")} ${bold(name)} is a ${underline("command")}, not a ${underline("tag")}. You can't manipulate commands.`;
        }

        return null;
    }

    async checkOwner(tag, ctx, action) {
        if (tag === null) {
            return null;
        }

        if (tag.owner !== ctx.author.id && !getClient().permManager.allowed(ctx.perm, "mod")) {
            const owner = await tag.getOwner(),
                ownerText = owner === "not found" ? " Tag owner not found." : fmt` The tag is owned by ${code(owner)}.`;

            return fmt`${configEmoji("warn")} You can only ${action} your own tags.${ownerText}`;
        }

        return null;
    }

    async handler(ctx) {
        if (Util.empty(ctx.argsText)) {
            return fmt`${configEmoji("info")} ${this.formatSubcmdHelp()} ${bold("tag_name")} ${code("[tag_args]")}`;
        }

        let t_name = ctx.arg("tagName"),
            t_args = ctx.arg("tagArgs"),
            debug = false;

        if (getClient().tagVM?.enableUserInspector && t_name === "debug") {
            debug = true;
            [t_name, t_args] = PositionalCommandReader.split(t_args, {
                lowercase: true
            });

            if (Util.empty(t_name)) {
                return fmt`${configEmoji("info")} ${this.formatSubcmdHelp()} ${bold("debug")} ${code("tag_name [tag_args]")}`;
            }
        }

        {
            let err;
            [t_name, err] = getClient().tagManager.checkName(t_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        let tag = await getClient().tagManager.fetch(t_name);

        if (tag === null) {
            let out = fmt`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;

            const { results: find } = await getClient().tagManager.search(t_name, { minDist: 0.3 }, { limit: 5 });

            if (!Util.empty(find)) {
                const names = this.formatNames(find);
                out = fmt`${out}\nDid you mean: ${names}?`;
            }

            return out;
        }

        if (debug) {
            let target, type;

            try {
                ({ tag: target, type } = await getClient().tagManager.resolveExecutionTag(tag));
            } catch (err) {
                return this.formatError(err, tag);
            }

            if (type !== "ivm") {
                return formatNonDebuggableTag(target, type);
            }

            const view = new InspectorLaunchView({
                label: fmt`tag ${bold(target.name)}`,
                run: ({ ctx: runCtx, signal, onInspectorReady }) =>
                    getClient().tagManager.execute(
                        target,
                        t_args,
                        {
                            msg: ctx.msg,
                            replyMsg: ctx.replyMsg
                        },
                        {
                            commandContext: runCtx,
                            enableInspector: true,
                            inspectorSourceUrl: `file:///tags/${target.name}.js`,
                            inspectorTitle: `tag inspector [${target.name}]`,
                            signal,
                            onInspectorReady
                        }
                    ),
                formatResult: out => this.formatReply(out, ctx.msg),
                formatError: err => this.formatError(err, target)
            });

            await view.send(ctx);
            return;
        }

        if (tag.isAlias) {
            try {
                tag = await getClient().tagManager.fetchAlias(tag);
            } catch (err) {
                return this.formatError(err, tag);
            }
        }

        let out;

        try {
            out = await getClient().tagManager.execute(
                tag,
                t_args,
                {
                    msg: ctx.msg,
                    replyMsg: ctx.replyMsg
                },
                {
                    commandContext: ctx
                }
            );
        } catch (err) {
            return this.formatError(err, tag);
        }

        return await this.formatReply(out, ctx.msg);
    }

    formatNames(names) {
        return join(names.map(bold), ", ");
    }

    formatTagReply(action, tag, name, parsed) {
        const { attachment, localFile } = parsed;

        const sources = Object.entries(TagCommand.sourceLabels)
                .filter(([key]) => parsed[key])
                .map(([, label]) => label),
            suffix = Util.empty(sources) ? "" : ` ${sources.join(" ")}`;

        const out = [fmt`${configEmoji("ok")} ${action} ${formatTagType(tag)} ${bold(name)}${suffix}.`];

        if (attachment) {
            out.push(this.attachmentWarning);
        }

        if (localFile) {
            out.push(this.localFileWarning);
        }

        return join(out, "\n");
    }

    formatError(err, tag) {
        const tagName = TypeTester.isObject(tag) ? tag.name : (tag ?? "");

        switch (err.name) {
            case "TagError":
                switch (err.message) {
                    case "Tag recursion detected":
                        return fmt`${configEmoji("warn")} Epic recursion fail: ${join(err.ref.map(bold), " -> ")}`;
                    case "Hop not found":
                        return fmt`${configEmoji("warn")} Tag ${bold(err.ref)} doesn't exist.`;
                    case "Tag is a binary tag": {
                        const name = Util.nonemptyString(err.ref) ? err.ref : tagName,
                            target = Util.nonemptyString(name) ? fmt` ${bold(name)}` : "";

                        return fmt`${configEmoji("warn")} Tag${target} is a binary tag.`;
                    }
                    default:
                        return fmt`${configEmoji("warn")} ${err.message}.`;
                }
            case "ClientError":
                return fmt`${configEmoji("error")} Can't execute script tag. ${err.message}.`;
            default: {
                const target = Util.nonemptyString(tagName) ? fmt` ${bold(tagName)}` : "",
                    header = fmt`${configEmoji("error")} Encountered exception while executing tag${target}:`;

                return DiscordUtil.formatErrorEmbed(header, err, {
                    charLimit: getConfig().errorCharLimit
                });
            }
        }
    }

    async formatReply(out, msg) {
        if (getClient().previewHandler.canPreview(out)) {
            return new ReplyResult(await getPreview(out, msg), { limitType: MessageLimitTypes.none });
        }

        return new ReplyResult(out, { useConfigLimits: true });
    }
}

export default TagCommand;
