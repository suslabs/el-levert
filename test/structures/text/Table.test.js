import { describe, expect, test, vi } from "vitest";

import Table from "../../../src/structures/text/table/Table.js";
import TableCellLayout from "../../../src/structures/text/table/TableCellLayout.js";
import TableFormat from "../../../src/structures/text/table/TableFormat.js";
import TableGrid from "../../../src/structures/text/table/TableGrid.js";
import { bold, table } from "../../../src/structures/text/format.js";

import UtilError from "../../../src/errors/UtilError.js";

describe("table revisions", () => {
    test("builds the same table with rows and staged edits", () => {
        const rows = [
            ["one\ntwo", "x"],
            [, "last"]
        ];
        const options = { style: "square", header: [["A", "B"]] };
        const built = new Table(rows, options);
        const staged = new Table([], { style: "square" }).setHeader(options.header).addRows(rows);
        const expected = "┌───┬────┐\n│A  │B   │\n├───┼────┤\n│one│x   │\n│two│    │\n│   │last│\n└───┴────┘";

        expect(built.render()).toBe(expected);
        expect(staged.render()).toBe(expected);
        expect(rows[1]).toEqual([, "last"]);
    });

    test("stores live style and preserves captured rows and custom glyphs", () => {
        const input = [["old"]];
        const report = new Table(input, { style: "square", verticalRules: "none" });
        const old = report.render();
        const snapshot = report.snapshot();
        const rows = report.rows();
        const lines = report.lines();
        const glyphs = { ...report.charset, leftRight: "x" };
        const clone = report.clone().setCell(0, 0, "clone");

        report.style = { charset: glyphs, horizontalRules: "frame" };
        glyphs.leftRight = "?";
        input[0][0] = "changed";
        expect(report.render()).toBe("xxx\nold\nxxx");
        report.setCell(0, 0, "new");

        expect(snapshot.getCell(0, 0).value).toBe("old");
        expect(rows.next().value.getCell(0).value).toBe("old");
        expect(Array.from(lines).join("\n")).toBe(old);
        expect(clone.getCell(0, 0).value).toBe("clone");
        expect(() => (report.style = { charset: { ...glyphs, leftRight: "色" } })).toThrow(UtilError);
        expect(report.render()).toBe("xxx\nnew\nxxx");
    });

    test("resolves draft spans, reads covered seats, and rejects structural overlap atomically", () => {
        const report = new Table([[{ value: "A", rowSpan: 2, colSpan: 2 }, "B"]]);

        expect(report.rowCount()).toBe(1);
        expect(() => report.snapshot()).toThrow("Unfinished table row span");
        const clone = report.clone();
        report.addRow(["C"]);
        expect(() => clone.snapshot()).toThrow("Unfinished");
        expect(report.getCell(1, 1)).toMatchObject({ row: 0, column: 0, value: "A" });
        expect(report.getCell(1, 2).value).toBe("C");

        const before = report.render();
        expect(() => report.setCell(1, 1, "wrong")).toThrow("covered");
        expect(() => report.setCell(0, 0, { value: "wrong", colSpan: 3 })).toThrow("Overlapping");
        expect(() => report.insertRows(1, [[]])).toThrow("crosses");
        expect(() => report.removeRows(1)).toThrow("splits");
        expect(() => report.insertColumns(1, [{}])).toThrow("splits");
        expect(() => report.removeColumns(1)).toThrow("splits");
        expect(report.render()).toBe(before);

        report.removeColumns(0, 2);
        expect(report.getCell(1, 0).value).toBe("C");
        report.insertColumns(0, [{ id: "gap" }]);
        expect(report.getCell(1, "gap")).toBeNull();
        report.setCell(1, "gap", 0);
        expect(report.getCell(1, "gap").value).toBe(0);
    });

    test("keeps topology for value replacement and places only new rows while appending", () => {
        const place = vi.spyOn(TableGrid.prototype, "_place");
        const report = new Table();
        try {
            for (let i = 0; i < 50; i++) {
                report.addRow([i]);
            }

            const grid = report.snapshot()._grid("body");
            const first = grid.rows[0];
            report.addRow([50]).setCell(0, 0, 99);

            const next = report.snapshot()._grid("body");
            expect(place).toHaveBeenCalledTimes(51);
            expect(next.rows[0].slots).toBe(first.slots);
            expect(next.rows[1]).toBe(grid.rows[1]);
            expect(grid.rows).toHaveLength(50);
            expect(grid.rows[0].cells[0].value).toBe(0);
            expect(next.rows[50].cells[0].value).toBe(50);
        } finally {
            place.mockRestore();
        }
    });

    test("converts records and projects fields and indivisible span groups", () => {
        const records = Table.fromRecords(
            [{ name: "Tin", units: 2 }, { name: "Copper", units: 10 }, { name: "Lead" }],
            [
                { id: "name", title: "Name" },
                { id: "units", title: "Units" }
            ]
        );
        const selected = records.select({
            columns: ["units", "name"],
            filter: row => row.getCell("units") !== null,
            sort: (a, b) => b.getCell("units").value - a.getCell("units").value,
            limit: 1
        });

        expect(selected.render("csv")).toBe("Units,Name\r\n10,Copper");
        expect(records.getCell(2, "units")).toBeNull();
        expect(() => records.setColumn("units", { id: "name" })).toThrow("Duplicate");

        const spans = new Table([[{ value: "wide", rowSpan: 2, colSpan: 2 }, "x"], ["y"], ["last"]]);
        expect(() => spans.select({ columns: [1, 0] })).toThrow("reorders");
        expect(() => spans.select({ filter: row => row.row !== 0 })).toThrow("splits");
        expect(() => spans.select({ offset: 1 })).toThrow("splits");
        expect(spans.select({ limit: 2 }).rowCount()).toBe(2);
        const transposed = spans.transpose();
        expect(transposed.getCell(1, 1)).toMatchObject({ value: "wide", rowSpan: 2, colSpan: 2 });
        expect(transposed.getCell(2, 1).value).toBe("y");
        expect(() => records.transpose()).toThrow("requires sections");
        expect(records.transpose({ sections: "all" }).getCell(0, 0).value).toBe("Name");
    });
});

describe("table layout and output", () => {
    test("draws intersecting spans and a continuation inside a rule", () => {
        const report = new Table([[{ value: "a\nb\nc", rowSpan: 2, colSpan: 2 }, "x"], ["y"]], {
            header: [[{ value: "Title", colSpan: 3 }]],
            style: "square",
            horizontalRules: "all"
        });

        expect(report.render()).toBe("┌─────┐\n│Title│\n├───┬─┤\n│a  │x│\n│b  ├─┤\n│c  │y│\n└───┴─┘");
    });

    test("uses display columns for Unicode, tabs, wrapping and captions", () => {
        const report = new Table(
            [
                ["界\té", "a\u0301👩‍🔬"],
                ["one two", "x"]
            ],
            { columns: [{ width: 4 }, { width: 3 }], maxWidth: 10, tabSize: 4, caption: "Items", notes: ["the end"] }
        );

        expect(report.render().split("\n")).toEqual([
            "  Items",
            "╭────┬───╮",
            "│界  │á👩‍🔬│",
            "│é   │   │",
            "│one │x  │",
            "│two │   │",
            "╰────┴───╯",
            "the end"
        ]);
        expect(() => report.render("text", { presentation: { maxWidth: 9 } })).toThrow("maximum width");
        expect(new Table([["界"]], { columns: [{ width: 1 }], overflow: "truncate" }).render()).toContain("│…│");
        expect(() => new Table([["界"]], { columns: [{ width: 1 }] }).render()).toThrow("column width");
        expect(() => new Table([["xy"]], { columns: [{ width: 1 }], overflow: "error" }).render()).toThrow(
            "column width"
        );
    });

    test("aligns decimals and wrapped words and keeps terminal styling separate", () => {
        const report = new Table(
            [
                ["2.5", "a b c d"],
                ["120", "x"]
            ],
            {
                columns: [
                    { width: 6, align: "decimal" },
                    { width: 6, align: "justify" }
                ],
                appearance: { foreground: "red" },
                horizontalRules: "none",
                verticalRules: "inner"
            }
        );

        expect(report.render()).toBe("  2.5 │a  b c\n      │d     \n120   │x     ");
        expect(report.render("ansi")).toContain("\x1b[31m  2.5 \x1b[0m│");
        expect(new Table([["\x1b[31mx\x1b[0m"]]).render()).toBe("╭─╮\n│x│\n╰─╯");
        expect(Array.from(report.lines({ format: "ansi" })).join("\n")).toBe(report.render("ansi"));
    });

    test("projects each anchor once and skips measurement for exports", () => {
        const measure = vi.spyOn(TableCellLayout, "measure");
        const formatValue = vi.fn(value => value.text);
        const report = new Table([[{ value: { text: "long" }, colSpan: 2 }]], {
            columns: [{ formatValue }, { align: "right" }],
            maxWidth: 6
        });

        try {
            expect(report.render()).toContain("long");
            expect(formatValue).toHaveBeenCalledTimes(1);
            expect(measure).toHaveBeenCalledTimes(1);
            expect(report.render("csv", { unsupported: "flatten" })).toBe("long,");
            expect(JSON.parse(report.render("json")).body[0][0].value).toBe("long");
            expect(formatValue).toHaveBeenCalledTimes(3);
            expect(measure).toHaveBeenCalledTimes(1);
        } finally {
            measure.mockRestore();
        }
    });

    test("exports escaped fields and anchors, with explicit flattening for unsupported spans", () => {
        const report = new Table([[{ value: "<b> & | \n", rowSpan: 2 }, '"a,b"'], ["next"]], {
            header: [
                ["Name", "Value"],
                ["Item", "Net"]
            ],
            footer: [["Total", 2n]],
            caption: "<Caption>",
            notes: ["<script>"],
            columns: [{ id: "name" }, { id: "value", align: "right" }]
        });

        expect(() => report.render("csv")).toThrow("cannot represent spans");
        expect(report.render("csv", { unsupported: "flatten", includeHeader: false, includeFooter: false })).toBe(
            '"<b> & | \n","""a,b"""\r\n,next'
        );
        expect(report.render("tsv", { unsupported: "flatten" })).toContain("\n\tnext\nTotal\t2");
        expect(() => report.render("markdown")).toThrow("one header");
        expect(report.render("markdown", { unsupported: "flatten" })).toContain("| Name<br>Item | Value<br>Net |");
        expect(report.render("markdown", { unsupported: "flatten" })).toContain("\\| <br>");
        expect(report.render("html")).toContain(
            '<td rowspan="2" style="text-align:left;vertical-align:top">&lt;b&gt; &amp; | <br></td>'
        );
        expect(report.render("html")).toContain("<p>&lt;script&gt;</p>");
        expect(JSON.parse(report.render("json", { includePresentation: true }))).toMatchObject({
            caption: "<Caption>",
            body: [[{ column: 0, rowSpan: 2 }, { column: 1 }], [{ column: 1 }]],
            footer: [[{ value: "Total" }, { value: "2" }]],
            columns: [{ id: "name" }, { id: "value", presentation: { align: "right" } }]
        });
        expect(() => new Table([[Infinity]]).render("json")).toThrow("nonfinite");
        expect(() => new Table([[{}]]).render()).toThrow("scalar projection");
    });

    test("allows independent formats and captures the model in the generated helper", () => {
        class ValuesFormat extends TableFormat {
            render(snapshot, options, values) {
                return Array.from(snapshot.rows(), row => values.cell(row.getCell("label"))).join(", ");
            }
        }

        const report = new Table([["plain"]], { columns: [{ id: "label" }] });
        expect(report.render(new ValuesFormat())).toBe("plain");

        report.setCell(0, "label", bold("ore"));
        const fragment = table(report, { language: "lua" });
        report.setCell(0, "label", "changed");

        expect(fragment.render(false)).toBe(table([[bold("ore")]]).render(false));
        expect(fragment.render(true)).toBe("```lua\n" + fragment.render(false) + "\n```");
        expect(table([]).render(true)).toBe("");
    });
});
