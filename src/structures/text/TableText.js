import TextValues from "./TextValues.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";
import { Table } from "../../util/misc/Table.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */

class TableText {
    /**
     * @param {Record<string, TextValue|null|undefined>} columns
     * @param {Record<string, TextValue|(TextValue|null|undefined)[]|null|undefined>} rows
     * @param {{style?: "light"|"heavy"|"doubleHorizontal"|"doubleVertical"|"double"|"custom", center?: boolean, extraSpaces?: number, sideLines?: boolean, language?: string, customCharset?: Record<string, Record<string, string>>}} [options]
     */
    static normalize(columns, rows, options) {
        if (!TypeTester.isPlainObject(columns) || !TypeTester.isPlainObject(rows)) {
            throw new UtilError("Text table requires column and row maps");
        }

        options = ObjectUtil.guaranteeObject(options);

        const language = TextValues.language(options.language);

        const headings = Object.create(null),
            cells = Object.create(null);

        let formatted = false;

        for (const [id, heading] of Object.entries(columns)) {
            const col = rows[id],
                values = Array.isArray(col) ? col : col == null ? [] : [col];

            const title = this.normalize(heading ?? "");
            formatted ||= typeof title !== "string";
            headings[id] = title;

            cells[id] = values.map(value => {
                const cell = this.normalize(value ?? "");
                formatted ||= typeof cell !== "string";
                return cell;
            });
        }

        const table = new Table(headings, cells, options.style, options);
        return { table, language, formatted };
    }

    static draw(data, out) {
        const { table, formatted } = data;

        if (!formatted) {
            return table.draw();
        }

        const headings = Object.create(null),
            rows = Object.create(null);

        const plain = value => (typeof value === "string" ? value : out.plain(value));

        for (const [id, heading] of Object.entries(table.columns)) {
            headings[id] = plain(heading);
            rows[id] = table.rows[id].map(plain);
        }

        return table.draw(headings, rows);
    }

    static emit(data, out) {
        out.literal(TableText.draw(data, out));
    }
}

export default TableText;
