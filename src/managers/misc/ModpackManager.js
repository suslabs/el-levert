import axios from "axios";

import Manager from "../Manager.js";
import Modpack from "../../structures/modpack/Modpack.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import ModpackError from "../../errors/ModpackError.js";

class ModpackManager extends Manager {
    static $name = "modpackManager";
    static loadPriority = 3;

    static requestTimeout = 30 * Util.durationMillis.second;
    static wildcardGuild = "*";

    constructor(enabled, configs) {
        super(enabled);

        this.configs = ObjectUtil.guaranteeObject(configs);
        this.guilds = new Map();
    }

    async load() {
        for (const [name, data] of Object.entries(this.configs)) {
            const pack = new Modpack(name.toLowerCase(), data, axios, ModpackManager.requestTimeout);

            this._addGuilds(pack);
            await pack.load();
        }
    }

    unload() {
        this.guilds.clear();
    }

    getForGuild(guildId) {
        if (guildId != null) {
            const pack = this.guilds.get(guildId);

            if (typeof pack !== "undefined") {
                return pack;
            }
        }

        return this.guilds.get(ModpackManager.wildcardGuild) ?? null;
    }

    static _formatServerLabel(id) {
        return id === this.wildcardGuild ? `Default modpack (${this.wildcardGuild})` : `Server ${id}`;
    }

    _addGuilds(pack) {
        for (const id of pack.guilds) {
            const other = this.guilds.get(id);

            if (typeof other !== "undefined") {
                throw new ModpackError(
                    `${ModpackManager._formatServerLabel(id)} is set up for both ${other.title} and ${pack.title}`,
                    { id }
                );
            }

            this.guilds.set(id, pack);
        }
    }
}

export default ModpackManager;
