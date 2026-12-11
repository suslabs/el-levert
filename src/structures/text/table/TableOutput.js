import TableFormat from "./TableFormat.js";
import TableOptions from "./TableOptions.js";
import TableSnapshot from "./TableSnapshot.js";
import TableValues from "./TableValues.js";
import DelimitedTableFormat from "./formats/DelimitedTableFormat.js";
import HtmlTableFormat from "./formats/HtmlTableFormat.js";
import JsonTableFormat from "./formats/JsonTableFormat.js";
import MarkdownTableFormat from "./formats/MarkdownTableFormat.js";
import MonospaceTableFormat from "./formats/MonospaceTableFormat.js";

import UtilError from "../../../errors/UtilError.js";

class TableOutput {
    static draw(snapshot, format, options, project = null) {
        options = TableOptions.draw(options);
        snapshot = TableOutput._presentation(snapshot, options);

        const renderer = format instanceof TableFormat ? format : TableOutput._pick(format);

        const values = new TableValues(snapshot, options.formatValue, project);

        const result = renderer.render(snapshot, options, values);

        if (typeof result !== "string") {
            throw new UtilError("Table format must return a string");
        }

        return result;
    }

    static lines(snapshot, options) {
        options = TableOptions.draw(options);
        snapshot = TableOutput._presentation(snapshot, options);

        const renderer = TableOutput._pick(options.format);

        const values = new TableValues(snapshot, options.formatValue);

        return renderer.lines(snapshot, values);
    }

    static _formats = Object.freeze({
        text: new MonospaceTableFormat(false),
        ansi: new MonospaceTableFormat(true),
        markdown: new MarkdownTableFormat(),
        html: new HtmlTableFormat(),
        csv: new DelimitedTableFormat(",", "\r\n"),
        tsv: new DelimitedTableFormat("\t", "\n"),
        json: new JsonTableFormat()
    });

    static _pick(format) {
        if (typeof format !== "string" || !Object.hasOwn(TableOutput._formats, format)) {
            throw new UtilError("Unknown table output format", { format });
        }

        return TableOutput._formats[format];
    }

    static _presentation(snapshot, options) {
        if (typeof options.presentation === "undefined") {
            return snapshot;
        }

        const { _grids, _columns, _ids, _presentation } = snapshot;

        const presentation = TableOptions.presentation(options.presentation, snapshot.rowCount(), _presentation);

        return new TableSnapshot(_grids, _columns, _ids, presentation);
    }
}

export default TableOutput;
