import { getClient } from "../../LevertClient.js";

import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import EmulationCommandUtil from "../../util/commands/EmulationCommandUtil.js";
import getInspectorAttachOutput from "../../util/vm/getInspectorAttachOutput.js";

class VMEvalCommand {
    static info = {
        name: "vm_eval",
        arguments: [
            {
                name: "debug",
                kind: "option",
                type: "boolean",
                aliases: ["d"]
            },
            ...EmulationCommandUtil.getMessageCliArguments(),
            {
                name: "code",
                kind: "rest",
                required: true
            }
        ]
    };

    async handler(ctx) {
        const parsed = await EmulationCommandUtil.resolveGuessedPathBody(ctx.arg("code"), {
            name: "script"
        });

        if (parsed.err !== null) {
            return `Error: ${parsed.err.message}`;
        }

        const code = parsed.body;

        if (Util.empty(code)) {
            return "Can't eval an empty script.";
        }

        const { user_id, emulatedMsg } = await EmulationCommandUtil.createCliMessageInput(ctx, code);

        const runOptions = {
            commandContext: ctx
        };

        if (ctx.arg("debug")) {
            Object.assign(runOptions, {
                enableInspector: true,
                inspectorSourceUrl: "file:///eval.js",
                inspectorTitle: `eval inspector [${user_id}]`,
                onInspectorReady: info => {
                    const output = getInspectorAttachOutput(info);
                    console.log(FormattedText.materialize(output, false));
                }
            });
        }

        let out = null;

        try {
            out = await getClient().tagVM.runScript(code, { msg: emulatedMsg }, runOptions);
        } catch (err) {
            if (err.name !== "VMError") {
                throw err;
            }

            out = `VMError: ${err.message}`;
        }

        return out;
    }
}

export default VMEvalCommand;
