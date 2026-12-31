import TableFormat from "../TableFormat.js";
import TableOptions from "../TableOptions.js";

import Util from "../../../../util/Util.js";

import UtilError from "../../../../errors/UtilError.js";

class MarkdownTableFormat extends TableFormat {
    render(snapshot, options, values) {
        const count = snapshot.columnCount,
            unsupported = options.unsupported;

        if (count === 0) {
            return "";
        }

        if (unsupported === TableOptions.unsupported.error) {
            const extraHeader = snapshot.rowCount(TableOptions.sections.header) > 1,
                hasFooter = snapshot.rowCount(TableOptions.sections.footer) > 0;

            if (extraHeader || hasFooter) {
                throw new UtilError("Markdown tables require one header and no footer");
            }
        }

        const header = Array.from({ length: count }, () => []),
            lines = [];

        for (const [section, rows] of this._sections(snapshot)) {
            for (const cells of rows) {
                const row = this._rectangular(cells, count, values, unsupported);

                if (section === TableOptions.sections.header) {
                    for (let i = 0; i < count; i++) {
                        if (!Util.empty(row[i])) {
                            header[i].push(this._escape(row[i]));
                        }
                    }
                } else {
                    lines.push(this._line(row.map(value => this._escape(value))));
                }
            }
        }

        const alignment = header.map((_, i) =>
            this._alignment(snapshot.getColumn(i).align ?? snapshot._presentation.align)
        );

        return [this._line(header.map(values => values.join("<br>"))), this._line(alignment), ...lines].join("\n");
    }

    _alignment(align) {
        switch (align) {
            case TableOptions.align.center:
                return ":---:";
            case TableOptions.align.right:
            case TableOptions.align.decimal:
                return "---:";
            default:
                return ":---";
        }
    }

    _line(cells) {
        return `| ${cells.join(" | ")} |`;
    }

    _escape(text) {
        return text.replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, "\\$&").replace(/\r\n|[\r\n]/g, "<br>");
    }
}

export default MarkdownTableFormat;
