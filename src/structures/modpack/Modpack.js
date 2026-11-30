import RecipeWorkerClient from "../../sources/RecipeWorkerClient.js";
import Questbook from "../questbook/Questbook.js";

import PackModes from "../PackModes.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class Modpack {
    static isConfigured(configs, part) {
        return Object.values(configs).some(data => typeof data[part] !== "undefined");
    }

    constructor(name, data, http) {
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

        this.recipes = typeof data.recipes === "undefined" ? null : new RecipeWorkerClient(http, data.recipes);
        this.questbook = typeof data.questbook === "undefined" ? null : new Questbook(title, data.questbook);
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
