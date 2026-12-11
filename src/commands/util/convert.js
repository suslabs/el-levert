import { fmt, bold, code, codeBlock, configEmoji, join } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ConversionUtil from "../../util/commands/ConversionUtil.js";

class ConvertCommand {
    static info = {
        name: "convert",
        aliases: ["c"],
        category: "util",
        args: "<value> <from_unit> <to_unit...>",
        description: "Convert numerical quantities between compatible measurement units.",
        usage: "- <value>: Numeric quantity to convert.\n- <from_unit>: Source unit of measurement.\n- <to_unit...>: One or more target units to convert into.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "inputText",
                kind: "positional"
            },
            {
                name: "unitText",
                kind: "rest"
            },
            {
                name: "units",
                from: "unitText",
                kind: "list"
            }
        ]
    };

    handler(ctx) {
        const inText = ctx.arg("inputText"),
            units = ctx.arg("units");

        if (Util.empty(inText) || Util.empty(units)) {
            return fmt(true)`${configEmoji("info")} ${this.formatArgsHelp("input from_unit to_unit ...")}`;
        }

        const inVal = Number.parseFloat(inText),
            [inUnit, ...outUnits] = units;

        if (Number.isNaN(inVal)) {
            return fmt(true)`${configEmoji("warn")} Invalid input value: ${code(inText)}.`;
        }

        let out;

        try {
            out = ConversionUtil.convert(inVal, inUnit, outUnits);
        } catch (err) {
            if (err.name !== "UtilError") {
                throw err;
            }

            const validUnits = fmt`Valid units are: ${join(ConversionUtil.validUnits.map(bold), ", ")}`;
            let errOut;

            switch (err.message) {
                case "No output units provided":
                    errOut = fmt`${bold("No")} output units provided.`;
                    break;
                case "Invalid input unit":
                    errOut = fmt`Invalid ${bold("input")} unit: ${code(inUnit)}.`;
                    break;
                case "Incompatible units":
                    errOut = fmt`Can't convert ${bold(inUnit)} to a different kind of unit.`;
                    break;
                case "Invalid output units":
                    errOut = Util.single(err.ref)
                        ? fmt`Invalid ${bold("output")} unit: ${code(Util.first(err.ref))}.`
                        : fmt`Invalid ${bold("output")} units provided.`;
                    break;
                default:
                    errOut = fmt`${err.message}.`;
                    break;
            }

            return fmt(true)`${configEmoji("warn")} ${errOut}\n${validUnits}`;
        }

        return codeBlock(out.join(" = "), "lua").render(true);
    }
}

export default ConvertCommand;
