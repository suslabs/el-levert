import createEnum from "../../util/createEnum.js";

/** @type {Readonly<{plain: "plain", discord: "discord"}>} */
const TextFormats = createEnum({
    plain: "plain",
    discord: "discord"
});

const textVariantDefault = "default";

/** @typedef {typeof TextFormats[keyof typeof TextFormats] | (string & Record<never, never>) | boolean} TextMode */

function normalizeTextFormat(mode) {
    switch (typeof mode) {
        case "boolean":
            return mode ? TextFormats.discord : TextFormats.plain;
        case "string":
            return mode.trim().toLowerCase() || null;
        default:
            return null;
    }
}

function textFormatKey(name) {
    name = typeof name === "string" ? normalizeTextFormat(name) : null;
    return name === textVariantDefault ? null : name;
}

export { TextFormats, normalizeTextFormat, textFormatKey, textVariantDefault };
