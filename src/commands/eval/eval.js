import { ScriptCommandType } from "../../parsers/command/type/index.js";
import ReplyResult from "../../structures/command/ReplyResult.js";
import InspectorLaunchView from "../../structures/views/InspectorLaunchView.js";

import { VMLanguages } from "../../structures/vm/VMLanguages.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import EmulationCommandUtil from "../../util/commands/EmulationCommandUtil.js";
import VMLanguage from "../../util/vm/VMLanguage.js";

const langNames = {
    js: "By default"
};

const altLangNames = {
    c: "THE C PROGRAMMING LANGUAGE",
    cpp: "C++ is a high-level programming language created by George Orwell",
    py: ":snake:"
};

function formatPathError(err) {
    return fmt`${configEmoji(err.level)} ${err.message}.`;
}

function formatEvalError(err) {
    const header = fmt`${configEmoji("error")} Encountered exception while executing script:`;

    return DiscordUtil.formatErrorEmbed(header, err, {
        charLimit: getConfig().errorCharLimit
    });
}

class EvalCommand {
    static info = {
        name: "eval",
        aliases: ["e", "exec"],
        args: "[--debug] <script>",
        description:
            "Execute Javascript code in an isolated sandbox environment or run code in other languages using subcommands.",
        usage: "- <script>: Javascript code, a Discord file URL, or a file attachment.\n- --debug, -d: Enable debug inspector output and memory diagnostics. Put options before the script and use `--` before code starting with an option name or a boolean value.",
        subcommands: ["c", "cpp", "py", "vm2", "langs", "key"],
        parser: {
            leadingOptions: true
        },
        arguments: [
            {
                name: "debug",
                kind: "option",
                type: "boolean",
                syntax: "both",
                shorthand: "d"
            },
            {
                name: "script",
                kind: "rest"
            }
        ]
    };

    load() {
        if (!getConfig().enableEval) {
            return false;
        }

        this.langNames = { ...langNames };
        this.subcommands.length = 0;
        this.subcommands.push("langs", "key");

        if (getConfig().enableOtherLangs) {
            this.subcommands.push("c", "cpp", "py");
            Object.assign(this.langNames, altLangNames);
        }

        if (getConfig().enableVM2) {
            this.subcommands.push("vm2");
        }
    }

    async evalBase(args, msg, options) {
        options = ObjectUtil.guaranteeObject(options);

        const allowFilePath = options.allowFilePath ?? false;

        let downloaded;

        try {
            downloaded = await getClient().tagManager.downloadBody(args, msg, "eval");
        } catch (err) {
            if (err.name === "TagError") {
                return {
                    body: null,
                    err: fmt`${configEmoji("warn")} ${err.message}.`
                };
            } else {
                return {
                    body: null,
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

        let body, language;

        if (downloaded === null) {
            const parsedBody = allowFilePath
                ? await EmulationCommandUtil.resolveGuessedPathBody(args, {
                      name: "script"
                  })
                : {
                      body: args,
                      err: null,
                      guessedPath: false
                  };

            if (parsedBody.err !== null) {
                return {
                    body: null,
                    language: null,
                    err: formatPathError(parsedBody.err)
                };
            }

            if (parsedBody.guessedPath) {
                ({ body, language } = parsedBody);
            } else {
                ({ body, language } = ScriptCommandType.parse(parsedBody.body));
            }
        } else {
            ({ body, language } = downloaded);
        }

        if (Util.empty(body)) {
            return {
                body: null,
                language: null,
                err: fmt`${configEmoji("error")} Can't eval an empty script.`
            };
        } else {
            return {
                body,
                language: VMLanguage.resolveScript(language, VMLanguages.js),
                err: null
            };
        }
    }

    async altevalBase(args, msg, lang, options) {
        const parsed = await this.evalBase(args, msg, options),
            body = parsed.body;

        if (parsed.err !== null) {
            return parsed.err;
        }

        let evalOut, resCode;

        try {
            [evalOut, resCode] = await getClient().externalVM.runScript(body, lang);
        } catch (err) {
            if (err.name !== "ExternalVMError") {
                const header = fmt`${configEmoji("error")} Encountered exception while executing script:`;

                return DiscordUtil.formatErrorEmbed(header, err, {
                    charLimit: getConfig().errorCharLimit
                });
            }

            let parsedJson = {};

            try {
                parsedJson = JSON.parse(err.message);
            } catch (parseErr) {
                return fmt`${configEmoji("error")} ${Util.capitalize(parseErr.message)}.`;
            }

            const format = Object.values(parsedJson)
                .map(errorEntry => ArrayUtil.guaranteeArray(errorEntry).map(Util.capitalize).join(", "))
                .join("\n");

            return fmt`${configEmoji("error")} ${format}.`;
        }

        switch (resCode) {
            case 3:
                break;
            case 6:
                const compileHeader = fmt`${configEmoji("error")} Script compilation failed:`;

                return DiscordUtil.formatErrorEmbed(compileHeader, evalOut.compileOutput, {
                    filename: "compile_error.js",
                    charLimit: getConfig().errorCharLimit
                });
            default:
                return fmt`${configEmoji("error")} ${getClient().externalVM.codes[resCode]}.`;
        }

        let out = "";

        if (!Util.empty(evalOut.stdout)) {
            out += `\n${evalOut.stdout}`;
        }

        if (!Util.empty(evalOut.stderr)) {
            if (!Util.empty(out)) {
                out += "\n\n";
            }

            out += `stderr:\n${evalOut.stderr}`;
        }

        return out;
    }

    canUseFilePath(ctx) {
        return getClient().permManager.isOwner(ctx.author.id);
    }

    async handler(ctx) {
        const debug = (ctx.arg("debug") ?? false) && (getClient().tagVM?.enableUserInspector ?? false),
            argsText = ctx.arg("script") ?? "";

        const parsed = await this.evalBase(argsText, ctx.msg, {
                allowFilePath: this.canUseFilePath(ctx)
            }),
            body = parsed.body;

        if (parsed.err !== null) {
            return parsed.err;
        }

        if (debug) {
            const view = new InspectorLaunchView({
                label: "eval session",
                run: ({ ctx: runCtx, signal, onInspectorReady }) =>
                    getClient().tagVM.runScript(
                        body,
                        {
                            msg: ctx.msg,
                            replyMsg: ctx.replyMsg
                        },
                        {
                            commandContext: runCtx,
                            language: parsed.language,
                            enableInspector: true,
                            inspectorSourceUrl: "file:///eval.js",
                            inspectorTitle: `eval inspector [${ctx.msg.author.id}]`,
                            signal,
                            onInspectorReady
                        }
                    ),
                formatError: formatEvalError
            });

            await view.send(ctx);
            return;
        }

        let out = null;

        try {
            out = await getClient().tagVM.runScript(
                body,
                {
                    msg: ctx.msg,
                    replyMsg: ctx.replyMsg
                },
                { commandContext: ctx, language: parsed.language }
            );
        } catch (err) {
            return formatEvalError(err);
        }

        return new ReplyResult(out, { useConfigLimits: true });
    }
}

export default EvalCommand;
