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
                name: "code",
                type: "string",
                required: true
            },
            {
                name: "debug",
                type: "boolean",
                defaultValue: false
            },
            {
                name: "msg",
                kind: "group",
                properties: EmulationCommandUtil.getMessageGroupProperties()
            },
            {
                name: "sourceUrl",
                type: "string"
            }
        ],
        response: [
            {
                name: "output",
                type: "any"
            }
        ]
    };

    async handler(ctx) {
        const { code, debug } = ctx.args;

        if (!Util.nonemptyString(code)) {
            return {
                output: "Can't eval an empty script."
            };
        }

        const { user_id, emulatedMsg } = await EmulationCommandUtil.createMessageInput(code, ctx.args.msg);

        const runOptions = {
            commandContext: ctx
        };

        if (debug) {
            Object.assign(runOptions, {
                enableInspector: true,
                inspectorSourceUrl: ctx.args.sourceUrl ?? "file:///eval.js",
                inspectorTitle: `eval inspector [${user_id}]`,
                onInspectorReady: info => {
                    const output = getInspectorAttachOutput(info);
                    ctx.send("inspector_ready", FormattedText.materialize(output, true));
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

        return {
            output: out
        };
    }
}

export default VMEvalCommand;
