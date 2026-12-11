import TextFormat from "./TextFormat.js";
import DiscordTextFormat from "./formats/DiscordTextFormat.js";

const TextFormats = Object.freeze({
    plain: { ref: TextFormat },
    discord: { ref: DiscordTextFormat }
});

export default TextFormats;
