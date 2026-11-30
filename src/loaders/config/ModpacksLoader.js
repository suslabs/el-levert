import BaseConfigLoader from "./BaseConfigLoader.js";

class ModpacksLoader extends BaseConfigLoader {
    constructor(logger, options) {
        super("modpacks", logger, options);
    }
}

export default ModpacksLoader;
