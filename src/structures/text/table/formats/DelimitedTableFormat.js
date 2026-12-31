import TableFormat from "../TableFormat.js";
import TableOptions from "../TableOptions.js";

class DelimitedTableFormat extends TableFormat {
    constructor(delimiter, eol) {
        super();

        this._delimiter = delimiter;
        this._eol = eol;
    }

    render(snapshot, options, values) {
        const { includeHeader, includeFooter, unsupported } = options,
            count = snapshot.columnCount;

        const lines = [];

        for (const [section, rows] of this._sections(snapshot)) {
            const skipHeader = section === TableOptions.sections.header && !includeHeader,
                skipFooter = section === TableOptions.sections.footer && !includeFooter;

            if (skipHeader || skipFooter) {
                continue;
            }

            for (const cells of rows) {
                const row = this._rectangular(cells, count, values, unsupported);
                lines.push(row.map(value => this._quote(value)).join(this._delimiter));
            }
        }

        return lines.join(this._eol);
    }

    _quote(value) {
        if (value.includes(this._delimiter) || /["\r\n]/.test(value)) {
            return `"${value.replaceAll('"', '""')}"`;
        }

        return value;
    }
}

export default DelimitedTableFormat;
