import Table from "./Table.js";
import TableOptions from "./TableOptions.js";
import TableOutput from "./TableOutput.js";
import TextValues from "../TextValues.js";

import ObjectUtil from "../../../util/ObjectUtil.js";

import UtilError from "../../../errors/UtilError.js";

/** @import { TableOptionsInput, TableRows } from "./TableOptions.js" */
/** @import TextFormatter from "../TextFormatter.js" */
/** @typedef {{language?: string}} TableCaptureOptions */
/** @typedef {TableOptionsInput & TableCaptureOptions} TableTextOptions */

class TableText {
    /**
     * @param {TextFormatter} formatter
     * @param {[rows: TableRows, options?: TableTextOptions] | [table: Table, options?: TableCaptureOptions]} args
     */
    static normalize(formatter, ...args) {
        let [rows, options] = args;
        options = ObjectUtil.guaranteeObject(options);

        const language = TextValues.language(options.language);

        let table;

        if (rows instanceof Table) {
            if (Object.keys(options).some(key => key !== "language")) {
                throw new UtilError("Captured table options accept only a code fence language");
            }

            table = rows;
        } else {
            table = new Table(rows, options);
        }

        return { snapshot: table.snapshot(), formatter, language };
    }

    static draw(data, out) {
        const { snapshot, formatter } = data;

        return TableOutput.draw(snapshot, TableOptions.drawFormat.text, null, value => {
            value = formatter.normalize(value);
            return typeof value === "string" ? value : out.plain(value);
        });
    }

    static emit(data, out) {
        out.literal(TableText.draw(data, out));
    }
}

export default TableText;
