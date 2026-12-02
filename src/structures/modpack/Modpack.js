import KnowledgeSourceRegistry from "../../sources/KnowledgeSourceRegistry.js";
import RecipeWorkerClient from "../../sources/RecipeWorkerClient.js";
import Questbook from "../questbook/Questbook.js";

import KnowledgeSourceTypes from "../../sources/KnowledgeSourceTypes.js";
import PackModes from "../PackModes.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class Modpack {
    static isConfigured(configs, part) {
        return Object.values(configs).some(data => typeof data[part] !== "undefined");
    }

    constructor(name, data, http, timeout) {
        data = ObjectUtil.guaranteeObject(data);

        const title = data.title ?? name,
            version = data.version ?? null;

        const guilds = data.guilds ?? [],
            modes = data.modes ?? [PackModes.normal];

        this.name = name;
        this.title = title;
        this.version = version;

        this.guilds = guilds;
        this.modes = modes;

        this.sources = new KnowledgeSourceRegistry(http, timeout);
        this._definitions = {};

        if (typeof data.recipes !== "undefined") {
            this._definitions[`${title} recipe worker`] = {
                type: KnowledgeSourceTypes.recipes,
                ref: RecipeWorkerClient,
                options: data.recipes
            };
        }

        if (typeof data.questbook !== "undefined") {
            this._definitions[`${title} questbook`] = {
                type: KnowledgeSourceTypes.questbook,
                ref: Questbook,
                options: { title, config: data.questbook }
            };
        }
    }

    async load() {
        await this.sources.load(this._definitions);
    }

    get label() {
        return this.version === null ? this.title : `${this.title} ${this.version}`;
    }

    hasMode(mode) {
        return this.modes.includes(mode);
    }

    getMode(expert) {
        return expert && this.hasMode(PackModes.expert) ? PackModes.expert : PackModes.normal;
    }
}

export default Modpack;
