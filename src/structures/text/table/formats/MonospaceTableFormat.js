import TableCanvas from "../TableCanvas.js";
import TableFormat from "../TableFormat.js";
import TableLayout from "../TableLayout.js";

class MonospaceTableFormat extends TableFormat {
    constructor(ansi) {
        super();

        this._ansi = ansi;
    }

    render(snapshot, options, values) {
        return Array.from(this.lines(snapshot, values)).join("\n");
    }

    *lines(snapshot, values) {
        const layout = new TableLayout(snapshot, values),
            canvas = new TableCanvas(layout, this._ansi);

        yield* canvas.lines();
    }
}

export default MonospaceTableFormat;
