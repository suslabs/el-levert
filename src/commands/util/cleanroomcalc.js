import { fmt, bold, code, configEmoji, list, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import CleanroomUtil from "../../util/commands/CleanroomUtil.js";

import ParserError from "../../errors/ParserError.js";

function parseDimensions(argsText) {
    const split = `${argsText ?? ""}`.split("x");

    if (split.length !== 3) {
        throw new ParserError("All cleanroom dimensions must be provided", {
            reason: "missing_dimensions",
            input: argsText,
            parts: split
        });
    }

    const dimensions = split.map(part => Util.parseInt(part));

    if (dimensions.some(dimension => Number.isNaN(dimension))) {
        throw new ParserError("Cleanroom dimensions must be numbers", {
            reason: "invalid_dimensions",
            input: argsText,
            dimensions
        });
    }

    return dimensions;
}

class CleanroomCalcCommand {
    static info = {
        name: "cleanroomcalc",
        aliases: ["crc"],
        category: "util",
        args: "<width>x<height>x<length>",
        description:
            "Calculates material requirements, casing blocks, filter casings, plascrete, and construction costs for a GregTech Cleanroom of given dimensions.",
        usage: "- <width>x<height>x<length>: Outer dimensions of the cleanroom in blocks (e.g. 5x5x5, 9x7x9).",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "dimensions",
                from: "argsText"
            }
        ]
    };

    handler(ctx) {
        const rawDims = ctx.arg("dimensions");

        let dims;

        try {
            dims = parseDimensions(rawDims);
        } catch (err) {
            if (err.name !== "ParserError") {
                throw err;
            }

            switch (err.ref?.reason) {
                case "missing_dimensions":
                    return fmt`${configEmoji("warn")} Invalid arguments specified. All dimensions must be provided in ${code("LxWxH")} format.`;
                case "invalid_dimensions":
                    return fmt`${configEmoji("warn")} Invalid dimensions: ${code(ctx.argsText)}.`;
                default:
                    throw err;
            }
        }

        let roomInfo;

        try {
            roomInfo = CleanroomUtil.calc(dims);
        } catch (err) {
            if (err.name !== "UtilError") {
                throw err;
            }

            if (err.message.includes("at least")) {
                return fmt`${configEmoji("warn")} Cleanroom size must be at least ${bold(CleanroomUtil.minSize.join("x"))}.`;
            } else if (err.message.includes("bigger")) {
                return fmt`${configEmoji("warn")} Cleanroom cannot be bigger than ${bold(CleanroomUtil.maxSize.join("x"))}.`;
            } else {
                return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        const header = fmt`${configEmoji("info")} Resources required for a ${code(ctx.argsText)} cleanroom:`;

        const embed = {
            fields: [
                {
                    name: "Cleanroom controller:",
                    value: list([number(roomInfo.controller)])
                },
                {
                    name: "Plascrete frame:",
                    value: list([number(roomInfo.frame)]),
                    inline: true
                },
                {
                    name: "Plascrete or glass walls:",
                    value: list([number(roomInfo.walls)]),
                    inline: true
                },
                {
                    name: "Filter casings:",
                    value: list([number(roomInfo.filters)]),
                    inline: true
                }
            ],
            footer: {
                text: "Subtract any hatches you want in the walls from the frame or wall amount."
            }
        };

        return {
            content: header,
            embeds: [embed]
        };
    }
}

export default CleanroomCalcCommand;
