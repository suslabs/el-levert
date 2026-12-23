import TableFormat from "../TableFormat.js";

class JsonTableFormat extends TableFormat {
    render(snapshot, options, values) {
        const includePresentation = options.includePresentation;

        const { caption, notes, ...presentation } = snapshot.presentation;

        const columns = Array.from({ length: snapshot.columnCount }, (_, i) => {
            const col = snapshot.getColumn(i);
            return includePresentation ? { id: col.id, presentation: this._columnPresentation(col) } : { id: col.id };
        });

        const output = {
            columns,
            caption: values.ancillary(caption, true),
            notes: notes.map(note => values.ancillary(note, true))
        };

        for (const [section, rows] of this._sections(snapshot)) {
            output[section] = Array.from(rows, cells =>
                cells.map(cell => {
                    const { column, rowSpan, colSpan, options } = cell,
                        value = values.cell(cell, true);

                    return includePresentation
                        ? { column, rowSpan, colSpan, value, presentation: options }
                        : { column, rowSpan, colSpan, value };
                })
            );
        }

        if (includePresentation) {
            output.presentation = presentation;
        }

        return JSON.stringify(output);
    }

    _columnPresentation(col) {
        const options = { ...col };
        delete options.id;
        delete options.title;
        delete options.formatValue;

        return options;
    }
}

export default JsonTableFormat;
