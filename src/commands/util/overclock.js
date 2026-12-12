import Overclocking from "../../util/commands/overclocking/Overclocking.js";
import OverclockArgumentParser from "../../util/commands/overclocking/OverclockArgumentParser.js";

import { OverclockingValues } from "../../structures/OverclockingValues.js";

import OverclockingModes from "../../util/commands/overclocking/OverclockingModes.js";
import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";

import { getClient } from "../../LevertClient.js";

import {
    fmt,
    bold,
    code,
    configEmoji,
    join,
    number,
    paragraphs,
    table,
    verbatim
} from "../../structures/text/format.js";
import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import CaseUtil from "../../util/misc/CaseUtil.js";

import ParserError from "../../errors/ParserError.js";
import OCError from "../../errors/OCError.js";

function getUsageText(cmd) {
    return fmt`${configEmoji("warn")} Invalid arguments specified. Use:
${cmd.formatArgsHelp("[mode] <EU> <duration> [base chance] [chance bonus] [parallel] [amperage]")}

EBF mode:
${cmd.formatArgsHelp("ebf <EU> <duration> <recipe heat> <coil heat> [parallel] [amperage]")}

Modes: ${OverclockArgumentParser.modes.join(", ")}
Default mode: ${OverclockingModes.standard}.
Use ${code("-")} to skip an optional positional argument.`;
}

function getParserErrorText(cmd, err) {
    switch (err.ref?.reason) {
        case "missing_args":
            return fmt`${configEmoji("warn")} Missing required argument: ${bold(CaseUtil.toWords(err.ref.field))}.\n\n${getUsageText(cmd)}`;
        case "invalid_mode":
            return fmt`${configEmoji("warn")} Invalid recipe mode: ${code(err.ref.mode)}.\n\n${getUsageText(cmd)}`;
        case "invalid_value":
            return fmt`${configEmoji("warn")} Invalid ${bold(CaseUtil.toWords(err.ref.field))}: ${code(err.ref.input)}.\n\n${getUsageText(cmd)}`;
        default:
            return getUsageText(cmd);
    }
}

function getCalculationErrorText(err) {
    switch (err.ref?.reason) {
        case "invalid_voltage":
            return fmt`${configEmoji("warn")} Invalid voltage specified: ${code(err.ref.voltage)}. Valid voltages are: ${join(OverclockingValues.voltageNames.map(bold), ", ")}.`;
        case "ce_no_uev":
            return fmt`${configEmoji("warn")} Nomifactory CE does not have UEV+ voltage; voltages in Nomifactory cap to MAX (same as UHV).`;
        case "no_voltage_match":
        case "no_output":
            return fmt`${configEmoji("warn")} Could not calculate. No supported voltage tier matches the input EU: ${code(err.ref.eu)}.`;
        default:
            return fmt`${configEmoji("warn")} ${err.message}.`;
    }
}

function resolveVoltage(ctx) {
    const directVoltage = ctx.arg("voltage");

    if (Util.nonemptyString(directVoltage)) {
        return directVoltage;
    }

    return OverclockingValues.voltageNames.find(name => ctx.arg(name.toLowerCase()) === true) ?? null;
}

function buildConfig(recipe, ctx) {
    const subtick = ctx.arg("subtick") === true,
        inputAmount = ctx.arg("input"),
        outputAmount = ctx.arg("output");

    return {
        ...recipe,
        tape: ctx.arg("tape") === true,
        subtick,
        extra: ctx.arg("extra") === true,
        tick: ctx.arg("tick") === true,
        rf: ctx.arg("rf") === true,
        rates: ctx.arg("rates") === true || inputAmount != null || outputAmount != null,
        text: ctx.arg("text") === true,
        auto: ctx.arg("auto") === true,
        voltage: resolveVoltage(ctx),
        timeMultiplier: ctx.arg("time") ?? 1,
        euMultiplier: ctx.arg("eu") ?? 1,
        count: ctx.arg("count") ?? 1,
        inputAmount,
        outputAmount,
        hasParallel: recipe.parallel != null || subtick
    };
}

function renderOutput(oc) {
    if (oc.auto) {
        return JSON.stringify(oc.outputs);
    }

    const report = table(oc.generateTable(), { language: "lua" });

    if (oc.text) {
        return report;
    }

    const power = fmt`${number(oc.eu, 3)} EU/t`,
        duration = Overclocking.formatDuration(oc.duration);

    const header = fmt`${configEmoji("info")} Input: ${bold(power)} for ${bold(duration)}`;

    const embed = { footer: { text: oc.notes }, description: report };

    return {
        content: header,
        embeds: [embed]
    };
}

function runRecipe(cmd, input, ctx) {
    let recipe;

    try {
        recipe = new OverclockArgumentParser().parse(input);
    } catch (err) {
        if (!(err instanceof ParserError)) {
            throw err;
        }

        return getParserErrorText(cmd, err);
    }

    let oc;

    try {
        oc = new Overclocking(buildConfig(recipe, ctx));
    } catch (err) {
        if (!(err instanceof OCError)) {
            throw err;
        }

        return getCalculationErrorText(err);
    }

    return renderOutput(oc);
}

function runBulk(cmd, input, ctx) {
    const lines = input.split(/\r?\n/).filter(line => !Util.empty(line.trim())),
        outputs = [];

    for (let i = 0; i < lines.length; i++) {
        const lineContext = ctx.withArgs(lines[i]),
            result = runRecipe(cmd, lineContext.arg("parts"), ctx);

        let output;

        if (result instanceof FormattedText) {
            output = result;
        } else if (typeof result === "string") {
            output = verbatim(result);
        } else {
            const payload = getClient().replyDelivery.renderer.render(result, { limitType: MessageLimitTypes.none });
            output = verbatim(JSON.stringify(payload));
        }

        outputs.push(fmt`Recipe ${i + 1}:\n${output}`);
    }

    return paragraphs(outputs);
}

class OverclockCommand {
    static info = {
        name: "overclock",
        aliases: ["oc", "oceu"],
        args: "[mode] <eu> <duration> [chance] [chance_bonus] [parallel] [amperage] [--options]",
        description: `Calculates GT recipe overclocking, voltage requirements, duration, and parallel throughput.

Syntax:
  %oc [mode] <EU> <duration> [base_chance] [chance_bonus] [parallel] [amperage] [--options]
  %oc ebf <EU> <duration> <recipe_heat> <coil_heat> [parallel] [amperage] [--options]

Note: <> marks required arguments, [] marks optional arguments. Use '-' to skip an argument.

Modes:
  standard: Normal overclocking (2x speed, 4x power). Default mode.
  ebf: Electric Blast Furnace mode; calculates heat difference overclocking.
  lcr: Large Chemical Reactor / perfect overclocking (4x speed, 4x power).
  ce: Emulates GTCE overclocking (2.8x speed, chance doubling per overclock).
  macerator: GTCE macerator mode with special chanced output handling.

Examples:
  %oc 120 20
  %oc 480 30s 100 10 4 2 --iv
  %oc ebf 1920 60.3s 3600 5200 4 1
  %oc lcr 2000 15s --rates --subtick`,
        usage: `- [mode]: Processing mode (standard, ebf, lcr, ce, macerator).
- <eu>: EU/t recipe cost.
- <duration>: Recipe time in seconds or ticks (e.g. 20, 30s).
- [base_chance]: Base chanced output percentage (1-100).
- [chance_bonus]: Tier chance increase percentage.
- [parallel]: Number of parallel operations.
- [amperage]: Available amperage (default: 1).
- <recipe_heat>: Required heat for EBF mode.
- <coil_heat>: Available coil heat for EBF mode.
- --tape: Maintenance/config hatch boost (0.9x duration).
- --subtick: Subtick overclocking (doubles parallel after reaching 1t).
- --extra: Outputs extra high-tier voltages (UHV through MAX).
- --rf: Treats input EU as RF cost (divides by 4).
- --time <multiplier>: Multiplies recipe duration by a factor.
- --eu <multiplier>: Multiplies recipe EU/t cost by a factor.
- --voltage, --<tier>: Filters output table to specified voltage tier.
- --rates: Displays item production rates (recipes/s) in the table.
- --input, --output <number>: Multiplies input/output rate by a factor.
- --count <number>: Sets recipe batch count.
- --tick: Displays recipe durations in ticks only.
- --text: Outputs formatted plain text table instead of rich embed.
- --auto: Automatically selects optimal voltage tier.
- --bulk: Calculates multiple recipes at once, one recipe per line.`,
        helpArgs: ["help", "-help", "-h", "--help", "usage"],
        category: "util",
        arguments: [
            {
                name: "tape",
                kind: "option",
                type: "boolean"
            },
            {
                name: "subtick",
                kind: "option",
                type: "boolean"
            },
            {
                name: "extra",
                kind: "option",
                type: "boolean"
            },
            {
                name: "tick",
                kind: "option",
                type: "boolean"
            },
            {
                name: "rf",
                kind: "option",
                type: "boolean"
            },
            {
                name: "rates",
                kind: "option",
                type: "boolean"
            },
            {
                name: "text",
                kind: "option",
                type: "boolean"
            },
            {
                name: "auto",
                kind: "option",
                type: "boolean"
            },
            {
                name: "bulk",
                kind: "option",
                type: "boolean"
            },
            {
                name: "voltage",
                kind: "option",
                type: "string"
            },
            {
                name: "time",
                kind: "option",
                type: "number"
            },
            {
                name: "eu",
                kind: "option",
                type: "number"
            },
            {
                name: "count",
                kind: "option",
                type: "integer"
            },
            {
                name: "input",
                kind: "option",
                type: "number"
            },
            {
                name: "output",
                kind: "option",
                type: "number"
            },
            ...OverclockingValues.voltageNames.map(name => ({
                name: name.toLowerCase(),
                kind: "option",
                type: "boolean"
            })),
            {
                name: "parts",
                kind: "list"
            },
            {
                name: "recipes",
                kind: "rest"
            }
        ]
    };

    handler(ctx) {
        const parts = ctx.arg("parts"),
            recipes = ctx.arg("recipes");

        if (Util.empty(parts)) {
            return getUsageText(this);
        }

        if (ctx.arg("bulk") === true) {
            return runBulk(this, recipes, ctx);
        }

        return runRecipe(this, parts, ctx);
    }
}

export default OverclockCommand;
