import Util from "../../../util/Util.js";

class TablePaint {
    static validColor(value) {
        return typeof value === "string" && (/^#[\da-f]{6}$/i.test(value) || Object.hasOwn(TablePaint._colors, value));
    }

    static ansi(text, paint) {
        if (paint == null || Util.empty(paint) || Util.empty(text)) {
            return text;
        }

        const { foreground, background, bold, dim, underline } = paint;

        const codes = [];

        if (foreground) {
            codes.push(TablePaint._ansiColor(foreground, false));
        }

        if (background) {
            codes.push(TablePaint._ansiColor(background, true));
        }

        if (bold) {
            codes.push(1);
        }

        if (dim) {
            codes.push(2);
        }

        if (underline) {
            codes.push(4);
        }

        return Util.empty(codes) ? text : `\u001b[${codes.join(";")}m${text}\u001b[0m`;
    }

    static css(paint) {
        if (paint == null) {
            return [];
        }

        const { foreground, background, bold, dim, underline } = paint;

        const styles = [];

        if (foreground) {
            styles.push(`color:${TablePaint._cssColor(foreground)}`);
        }

        if (background) {
            styles.push(`background-color:${TablePaint._cssColor(background)}`);
        }

        if (bold) {
            styles.push("font-weight:bold");
        }

        if (dim) {
            styles.push("opacity:0.65");
        }

        if (underline) {
            styles.push("text-decoration:underline");
        }

        return styles;
    }

    static _colors = {
        black: [0, "#000000"],
        red: [1, "#800000"],
        green: [2, "#008000"],
        yellow: [3, "#808000"],
        blue: [4, "#000080"],
        magenta: [5, "#800080"],
        cyan: [6, "#008080"],
        white: [7, "#c0c0c0"],
        gray: [60, "#808080"],
        brightRed: [61, "#ff0000"],
        brightGreen: [62, "#00ff00"],
        brightYellow: [63, "#ffff00"],
        brightBlue: [64, "#0000ff"],
        brightMagenta: [65, "#ff00ff"],
        brightCyan: [66, "#00ffff"],
        brightWhite: [67, "#ffffff"]
    };

    static _ansiColor(color, bg) {
        if (color.startsWith("#")) {
            const rgb = color
                .slice(1)
                .match(/../g)
                .map(val => parseInt(val, 16));

            return `${bg ? 48 : 38};2;${rgb.join(";")}`;
        }

        return Util.first(TablePaint._colors[color]) + (bg ? 40 : 30);
    }

    static _cssColor(color) {
        return color.startsWith("#") ? color : TablePaint._colors[color][1];
    }
}

export default TablePaint;
