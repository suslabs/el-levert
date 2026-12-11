import { AxiosError } from "axios";
import { EmbedBuilder } from "discord.js";

import RecipeWorkerClient from "../../sources/RecipeWorkerClient.js";
import ListDetail from "./ListDetail.js";
import ReplyView from "./ReplyView.js";
import AttachmentComponent from "../components/AttachmentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";
import Paginator from "../components/Paginator.js";

import { OverclockingValues } from "../OverclockingValues.js";
import PackModes from "../PackModes.js";

import { getClient } from "../../LevertClient.js";

import FormattedText from "../text/FormattedText.js";
import { fmt, bold, code, configEmoji, italic, join, paragraphs, url as formatUrl } from "../text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import HTMLUtil from "../../util/misc/HTMLUtil.js";

import ModpackError from "../../errors/ModpackError.js";

function formatText(html, limit) {
    const str = HTMLUtil.stripTags(html);
    return typeof limit === "number" ? Util.trimString(str, limit, null, { tight: true }) : str;
}

function formatStats(eu, dur, tier) {
    const time = Number.isFinite(dur) ? `${dur / OverclockingValues.ticksPerSecond}s` : "";

    return [
        Number.isFinite(eu) && eu !== 0 && `${eu} EU/t`,
        time && `${time}${tier && tier !== "?" ? ` (${formatText(tier, 12)})` : ""}`
    ].filter(Boolean);
}

function formatVariants(recipe, limit) {
    const variants = recipe.variants ?? [];

    if (Util.empty(variants)) {
        return "";
    }

    const machines = ArrayUtil.unique(
        variants.map(variant => variant.type).filter(type => type && type !== recipe.type)
    );

    return Util.empty(machines)
        ? `+${variants.length} variant${Util.single(variants) ? "" : "s"}`
        : `also ${formatText(machines.join(", "), limit)}`;
}

class RecipeView {
    static color = 0xa78bfa;

    static notice(description) {
        const text = FormattedText.materialize(description, true);
        return new ReplyView([new EmbedComponent(RecipeView._createEmbed().setDescription(text))]);
    }

    static help(command, pack) {
        const options = [fmt`${code("--light")} light card`, fmt`${code("--list")} always list`];

        if (pack.hasMode(PackModes.expert)) {
            options.unshift(fmt`${code("--expert")} hard mode`);
        }

        return RecipeView.notice(
            paragraphs([
                fmt`${bold("Search & view")}\n${code(command + " <item>")} — list an item's recipes\n${code(command + " <item> <machine>")} — filter by machine (EBF, LCR, mixer, …)`,
                fmt`${bold("Uses")}\n${code(command + " <item> --uses")} — recipes that consume the item`,
                fmt`${bold("Options")}\n${join(options, " • ")}`,
                fmt`${bold("Pagination")}\n${join(["--page <num>", "--limit <num>", "--all"].map(code), ", ")}`
            ])
        );
    }

    constructor(pack, recipes, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const query = options.query ?? "",
            number = options.number ?? null;

        const uses = options.uses ?? false,
            list = options.list ?? false;

        const mode = options.mode ?? PackModes.normal,
            light = options.light ?? false;

        this.recipes = recipes;
        this.data = data;

        this.query = query;
        this.number = number;
        this.mode = data.mode ?? mode;
        this.uses = uses;

        this.list = list;
        this.theme = light ? "light" : null;

        this.label = this.uses ? "Use" : "Recipe";
        this.footer = pack.hasMode(PackModes.expert) ? `${pack.label} • ${this.mode} mode` : pack.label;
    }

    async reply(ctx) {
        const { item, error } = this.data;

        if (error === RecipeWorkerClient.notFoundError || item == null) {
            const query = Util.trimString(this.query, 200, null, { tight: true });
            return RecipeView.notice(fmt`:mag: No item found for ${code(query)}${this._alternatives()}`);
        }

        const entries = (this.uses ? this.data.uses : this.data.recipes) ?? [];

        if (Util.empty(entries)) {
            return this._renderEmpty(item);
        }

        const count = entries.length;

        const { all } = Paginator.getOptions(ctx);

        if (!this.list && this.number !== null) {
            const entry = entries[this.number - 1];

            if (typeof entry === "undefined") {
                return RecipeView.notice(fmt`${configEmoji("warn")} ${this.label} number must be 1–${count}.`);
            }

            return await this._renderItem(item, { entry, number: this.number }, count);
        } else if (!this.list && !all && !this.uses && Util.single(entries)) {
            return await this._renderItem(item, { entry: Util.first(entries), number: 1 }, count);
        }

        const items = entries.map((entry, i) => ({ entry, number: i + 1 }));

        if (all) {
            return this._result(this._title(item.name, true), join(this._formatLines(items), "\n"));
        }

        return await new ListDetail({
            items,
            renderItem: result => this._renderItem(item, result, count),
            getLabel: result => result.number,
            render: (results, info) => this._renderList(item, results, info)
        }).send(ctx);
    }

    static _createEmbed() {
        return new EmbedBuilder().setColor(RecipeView.color);
    }

    _alternatives(machine = null) {
        const names = (this.data.alternatives ?? [])
            .filter(alt => machine === null || alt.hasMachine)
            .slice(0, 5)
            .map(alt => bold(formatText(alt.name, 100)));

        if (Util.empty(names)) {
            return "";
        } else if (machine !== null) {
            return fmt`\nThese have ${machine} recipes: ${join(names, ", ")}.`;
        }

        return fmt`\nDid you mean: ${join(names, ", ")}`;
    }

    _renderEmpty(item) {
        const name = bold(formatText(item.name, 200)),
            machine = this.data.machineFilter;

        let description;

        if (this.uses) {
            description = fmt`${name} isn't used as an input in any indexed recipe.`;
        } else if (machine) {
            const machineName = formatText(machine, 100);

            const types = formatText((item.types ?? []).join(", "), 600),
                available = Util.empty(types) ? "" : `\nIt has recipes in: ${types}.`;

            description = fmt`${name} has no ${bold(machineName)} recipes.${available}${this._alternatives(machineName)}`;
        } else {
            description = fmt`${name} has no listed recipes.`;
        }

        return RecipeView.notice(fmt`${configEmoji("info")} ${description}`);
    }

    _describeRecipe(recipe, limit) {
        const name = recipe.itemName ? fmt` → ${bold(formatText(recipe.itemName, limit))}` : "",
            summary = join(
                [
                    fmt`${formatText(recipe.type, limit)}${name}`,
                    ...formatStats(recipe.eu, recipe.dur, recipe.tier),
                    recipe.heat > 0 && `${recipe.heat}K`,
                    recipe.clean && "cleanroom",
                    formatVariants(recipe, limit)
                ].filter(Boolean),
                " • "
            );

        const inputs = recipe.ins ? fmt`from ${bold(formatText(recipe.ins, limit))}` : "",
            outputs = recipe.outs ? fmt`→ ${bold(formatText(recipe.outs, limit))}` : "";

        return inputs || outputs ? fmt`${summary}\n  ${join([inputs, outputs].filter(Boolean), " ")}` : summary;
    }

    _describeUse(use, limit) {
        const summary = join(
            [fmt`makes ${bold(formatText(use.n, limit))} — ${formatText(use.t, limit)}`, ...formatStats(use.e, use.d)],
            " • "
        );

        const inputs = use.i ? fmt` from ${bold(formatText(use.i, limit))}` : "";

        return fmt`${summary}${inputs}`;
    }

    _describeEntry(entry, limit) {
        return this.uses ? this._describeUse(entry, limit) : this._describeRecipe(entry, limit);
    }

    _machineSuffix() {
        const machine = this.data.machineFilter;
        return !this.uses && machine ? ` (${formatText(machine, 60)})` : "";
    }

    _title(name, showMachine = false) {
        const prefix = this.uses ? "Uses: " : "",
            suffix = showMachine ? fmt(true)`${this._machineSuffix()}` : "",
            limit = DiscordUtil.embedLimits.title - prefix.length - suffix.length;

        name = fmt`${formatText(name)}`.render(true, limit);
        return `${prefix}${name}${suffix}`;
    }

    _result(title, description, image = null) {
        description = description.render(true);
        const embed = RecipeView._createEmbed().setTitle(title).setFooter({ text: this.footer });

        if (image !== null) {
            embed.setImage(image);
        }

        if (Util.empty(description)) {
            return new ReplyView([new EmbedComponent(embed)]);
        }

        const preview = new ReplyView([new EmbedComponent({ ...embed.data, description })]);
        const { view, oversized } = getClient().replyDelivery.renderer.inspectEmbeds(preview);

        if (oversized) {
            const file = AttachmentComponent.fromText(description, "recipes.md");
            return new ReplyView([new EmbedComponent(embed), file]);
        }

        return view;
    }

    _formatLines(results) {
        return results.map(({ entry, number }) => fmt`${code(number)} ${this._describeEntry(entry, 100)}`);
    }

    _renderList(item, results, info) {
        const { page, totalPages, totalCount } = info;

        const lines = this._formatLines(results);

        if (totalPages > 1 && this.uses) {
            const last = results.at(-1).number,
                shown = page === 1 ? last : `${Util.first(results).number}–${last}`;

            lines.push(`… showing ${shown} of ${totalCount}`);
        } else if (totalPages > 1) {
            lines.push(`… page ${page} of ${totalPages} (${totalCount} recipes)`);
        }

        if (!this.uses && this.data.hotChain && this.data.machineFilter) {
            const machine = formatText(this.data.machineFilter, 60);
            lines.push(italic(fmt`${configEmoji("info")} Showing the hot ingot — the ${machine} step.`));
        }

        return this._result(this._title(item.name, true), join(lines, "\n"));
    }

    async _getCardUrl(entry, itemId, number) {
        try {
            const idx = this.uses ? 0 : (entry.idx ?? number - 1);

            return await this.recipes.renderCard(entry.itemId ?? itemId, idx, this.mode, {
                theme: this.theme,
                machine: entry.idx == null ? this.data.machineFilter : null,
                use: this.uses ? entry : null
            });
        } catch (err) {
            if (err instanceof ModpackError || err instanceof AxiosError) {
                return null;
            }

            throw err;
        }
    }

    async _renderItem(item, result, count) {
        const { entry, number } = result;

        const title = this._title(entry.itemName ?? item.name);

        const name = bold(formatText(item.name, 200)),
            separator = this.uses ? " " : " — ",
            position = italic(fmt`${this.label.toLowerCase()} ${number} of ${count}${this._machineSuffix()}`);

        const url = await this._getCardUrl(entry, item.id, number);

        let description = fmt`${name}${separator}${this._describeEntry(entry)}\n${position}`;

        if (url === null && !this.uses) {
            const link = formatUrl(this.recipes.getItemUrl(item.id), { preview: false });
            description = fmt`${description}\n:link: ${link}`;
        }

        return this._result(title, description, url);
    }
}

export default RecipeView;
