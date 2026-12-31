import tableStyles from "./tableStyles.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import { graphemes, stringWidth } from "../../../util/misc/stringWidth.js";

import UtilError from "../../../errors/UtilError.js";

class TableStyle {
    static names = Object.freeze(Object.keys(tableStyles));

    static resolve(style) {
        if (typeof style === "string" && Object.hasOwn(this._presets, style)) {
            return this._presets[style];
        }

        if (!TypeTester.isPlainObject(style) || !TypeTester.isPlainObject(style.charset)) {
            throw new UtilError("Invalid table style");
        }

        const { horizontalRules = "sections", verticalRules = "all" } = style;

        const charset = {};

        for (const key of this._keys) {
            const glyph = style.charset[key];

            if (!this._validGlyph(glyph)) {
                throw new UtilError("Invalid table glyph", { key });
            }

            charset[key] = glyph;
        }

        Object.freeze(charset);

        const value = Object.freeze({ charset, horizontalRules, verticalRules });

        return this._record(value, charset, horizontalRules, verticalRules);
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

    static _validGlyph(glyph) {
        if (!Util.nonemptyString(glyph)) {
            return false;
        }

        if (!Util.single(Array.from(graphemes(glyph)))) {
            return false;
        }

        return stringWidth(glyph) === 1 && !/[\p{Cc}]/u.test(glyph);
    }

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
