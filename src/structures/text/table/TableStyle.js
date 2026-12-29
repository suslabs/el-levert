import tableStyles from "./tableStyles.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import { graphemes, stringWidth } from "../../../util/misc/stringWidth.js";

import UtilError from "../../../errors/UtilError.js";

class TableStyle {
    static names = Object.freeze(Object.keys(tableStyles));

    static horizontalModes = Object.freeze(["none", "frame", "sections", "all"]);
    static verticalModes = Object.freeze(["none", "frame", "inner", "all"]);

    static resolve(style) {
        if (typeof style === "string" && Object.hasOwn(this._presets, style)) {
            return this._presets[style];
        }

        if (!TypeTester.isPlainObject(style) || !TypeTester.isPlainObject(style.charset)) {
            throw new UtilError("Invalid table style");
        }

        const { horizontalRules = "sections", verticalRules = "all" } = style;

        this.validateRules(horizontalRules, verticalRules);

        const charset = {};

        for (const key of this._keys) {
            const glyph = style.charset[key];

            if (
                !Util.nonemptyString(glyph) ||
                !Util.single(Array.from(graphemes(glyph))) ||
                stringWidth(glyph) !== 1 ||
                /[\p{Cc}]/u.test(glyph)
            ) {
                throw new UtilError("Invalid table glyph", { key });
            }

            charset[key] = glyph;
        }

        Object.freeze(charset);
        const value = Object.freeze({ charset, horizontalRules, verticalRules });

        return this._record(value, charset, horizontalRules, verticalRules);
    }

    static validateRules(horizontal, vertical) {
        if (typeof horizontal !== "undefined" && !this.horizontalModes.includes(horizontal)) {
            throw new UtilError("Invalid horizontal table rules");
        }

        if (typeof vertical !== "undefined" && !this.verticalModes.includes(vertical)) {
            throw new UtilError("Invalid vertical table rules");
        }
    }

    static _keys = [
        "up",
        "right",
        "upRight",
        "down",
        "upDown",
        "rightDown",
        "upRightDown",
        "left",
        "leftUp",
        "leftRight",
        "leftUpRight",
        "downLeft",
        "downLeftUp",
        "rightDownLeft",
        "cross"
    ];

    static _record(value, charset, horizontalRules, verticalRules) {
        const glyphs = Object.freeze([" ", ...this._keys.map(key => charset[key])]);

        return Object.freeze({
            value,
            charset,
            horizontalRules,
            verticalRules,
            glyphs
        });
    }

    static _presets = Object.fromEntries(
        TableStyle.names.map(name => {
            const preset = tableStyles[name];

            const {
                glyphs,
                horizontalRules = "sections",
                verticalRules = "all"
            } = typeof preset === "string" ? { glyphs: preset } : preset;

            const charset = Object.freeze(Object.fromEntries(TableStyle._keys.map((key, i) => [key, glyphs[i + 1]])));
            return [name, TableStyle._record(name, charset, horizontalRules, verticalRules)];
        })
    );
}

export default TableStyle;
