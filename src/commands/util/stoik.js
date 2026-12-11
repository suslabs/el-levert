import { EmbedBuilder } from "discord.js";

import Stoik from "../../parsers/stoik/Stoik.js";
import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import { getEmoji } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, join, table, underline } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ArrayUtil from "../../util/ArrayUtil.js";

function evaluate(ctx, side) {
    try {
        const molec = Stoik.evaluate(ctx);
        return [molec, null];
    } catch (err) {
        if (err.name !== "StoikError") {
            throw err;
        }

        const out = fmt(
            true
        )`${configEmoji("warn")} Malformed ${bold(side + "-hand side")} expression. ${formatError(err)}`;

        return [null, out];
    }
}

function formatError(err) {
    if (typeof err.ref === "undefined") {
        return err.message + ".";
    }

    const { idx, type, token, after, for: _for } = err.ref,
        [word] = PositionalCommandReader.split(err.message);

    const parts = [fmt`${word} ${bold(type)}`];

    if (typeof _for !== "undefined") {
        parts.push(fmt` for ${_for}`);
    }

    if (typeof token !== "undefined") {
        parts.push(fmt`: ${code(token)}`);
    }

    if (typeof after !== "undefined") {
        parts.push(fmt` after: ${bold(after)}`);
    }

    if (typeof idx !== "undefined") {
        parts.push(fmt` at index: ${bold(idx)}`);
    }

    if (
        typeof _for === "string" &&
        [token, after, idx].every(value => typeof value === "undefined") &&
        TypeTester.charType(Util.last(_for)) !== "other"
    ) {
        parts.push(".");
    }

    return join(parts);
}

function formatElement(element, count, maxLength) {
    const elemPad = " ".repeat(2 - element.length),
        countPad = " ".repeat(maxLength - count.length);

    return `${element}:${elemPad} ${countPad}${count}`;
}

class StoikCommand {
    static info = {
        name: "stoik",
        category: "util",
        args: "<reactants> -> <products>",
        description: "Parses and balances chemical equations, verifying stoichiometry between reactants and products.",
        usage: "- <reactants> -> <products>: Chemical reaction equation separated by '->' or '='.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "left",
                kind: "positional",
                separator: ["=", "->"],
                index: 0
            },
            {
                name: "right",
                kind: "positional",
                separator: ["=", "->"],
                index: 1
            }
        ]
    };

    handler(ctx) {
        const left = ctx.arg("left"),
            right = ctx.arg("right");

        if (Util.empty(left) || Util.empty(right)) {
            return `${getEmoji("warn")} No expression provided. Please format the equation like:
\`Reactant1 + Reactant2 -> Product1 + Product2\`

Example: \`3CuSO4 + 2Al(NO3)3 -> 3Cu(NO3)2 + Al2(SO4)3\``;
        }

        let leftMolec, rightMolec, err;
        [leftMolec, err] = evaluate(left, "left");

        if (err !== null) {
            return err;
        }

        [rightMolec, err] = evaluate(right, "right");

        if (err !== null) {
            return err;
        }

        const equation = Stoik.formatEquation(leftMolec, rightMolec),
            [balanced, infoRows] = Stoik.checkBalance(equation);

        const status = balanced ? "is balanced" : "is not balanced";
        const header = fmt(true)`${configEmoji(balanced ? "ok" : "error")} Your reaction ${underline(status)}.`;

        for (const val of infoRows) {
            for (const [key, value] of Object.entries(val)) {
                if (typeof value === "number") {
                    val[key] = Util.formatNumber(value);
                }
            }
        }

        const maxLeft = ArrayUtil.maxLength(infoRows.map(val => val.reactantCount)),
            maxRight = ArrayUtil.maxLength(infoRows.map(val => val.productCount));

        const columns = {
                left: "Reactants",
                right: "Products",
                res: "Balanced"
            },
            rows = {
                left: infoRows.map(val => formatElement(val.element, val.reactantCount, maxLeft)),
                right: infoRows.map(val => formatElement(val.element, val.productCount, maxRight)),
                res: infoRows.map(val => (val.balanced ? "✓" : "✗"))
            };

        const layout = table(columns, rows, {
            sideLines: false,
            center: true,
            language: "lua"
        });

        const embed = new EmbedBuilder().setDescription(layout.render(true));

        return {
            content: header,
            embeds: [embed]
        };
    }
}

export default StoikCommand;
