import axios from "axios";

import Manager from "../Manager.js";
import Modpack from "../../structures/modpack/Modpack.js";

import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import ModpackError from "../../errors/ModpackError.js";

class ModpackManager extends Manager {
    static $name = "modpackManager";
    static loadPriority = 3;

    static requestTimeout = 30 / Util.durationSeconds.milli;

    constructor(enabled, configs) {
        super(enabled);

        this.configs = ObjectUtil.guaranteeObject(configs);
        this.guilds = new Map();
    }

    async load() {
        for (const [name, data] of Object.entries(this.configs)) {
            const pack = new Modpack(name.toLowerCase(), data, axios);

            this._addGuilds(pack);

            if (pack.questbook !== null) {
                await this._loadQuestbook(pack);
            }
        }
    }

    getForGuild(guildId) {
        return this.guilds.get(guildId) ?? null;
    }

    _addGuilds(pack) {
        for (const id of pack.guilds) {
            const other = this.guilds.get(id);

            if (typeof other !== "undefined") {
                throw new ModpackError(`Server ${id} is set up for both ${other.title} and ${pack.title}`, { id });
            }

            this.guilds.set(id, pack);
        }
    }

    async _loadQuestbook(pack) {
        const book = pack.questbook;

        try {
            const books = await book.source.fetch(axios, ModpackManager.requestTimeout);

            for (const [mode, parsed] of books) {
                const count = book.load(mode, parsed);
                getLogger().info(`Loaded ${count} ${mode} quests for the ${pack.title} questbook.`);
            }
        } catch (err) {
            getLogger().error(`Couldn't load the ${pack.title} questbook:`, err);
            pack.questbook = null;
        }
    }
}

export default ModpackManager;
