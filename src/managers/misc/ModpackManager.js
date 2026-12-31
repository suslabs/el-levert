import Manager from "../Manager.js";

import Modpack from "../../structures/modpack/Modpack.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import AbortContext from "../../util/misc/AbortContext.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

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
        this.http = null;
    }

    async load() {
        const http = HTTPUtil.createAxiosClient(
            { allowLocalhostRequests: true, timeout: ModpackManager.requestTimeout },
            ModpackError
        );
        http.interceptors.request.use(reqConfig => HTTPUtil.applyRequestDefaults(reqConfig, AbortContext.get()));

        const guilds = new Map();

        try {
            for (const [name, data] of Object.entries(this.configs)) {
                const pack = new Modpack(name.toLowerCase(), data, http, ModpackManager.requestTimeout);

                ModpackManager._addGuilds(guilds, pack);
                await pack.load();
            }
        } catch (err) {
            HTTPUtil.destroyAxiosClient(http);
            throw err;
        }

        if (this.http !== null) {
            HTTPUtil.destroyAxiosClient(this.http);
        }

        this.http = http;
        this.guilds = guilds;
    }

    unload() {
        HTTPUtil.destroyAxiosClient(this.http);
        this.http = null;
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

    static _addGuilds(guilds, pack) {
        for (const id of pack.guilds) {
            const other = guilds.get(id);

            if (typeof other !== "undefined") {
                throw new ModpackError(
                    `${this._formatServerLabel(id)} is set up for both ${other.title} and ${pack.title}`,
                    { id }
                );
            }

            guilds.set(id, pack);
        }
    }
}

export default ModpackManager;
