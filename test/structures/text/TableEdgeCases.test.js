import { Writable } from "node:stream";

import { describe, expect, test } from "vitest";

import Table from "../../../src/structures/text/table/Table.js";
import TableStream from "../../../src/structures/text/table/TableStream.js";
import { bold } from "../../../src/structures/text/format.js";

import UtilError from "../../../src/errors/UtilError.js";

describe("table edge cases", () => {
    test("handles Unicode widths, control characters, wrapping, truncation, and decimal alignment", () => {
        const sanitized = new Table([["\u001b[32mok\u001b[0m\u0007\u0001"]]);
        expect(sanitized.render()).toBe("╭───╮\n│ok\uFFFD│\n╰───╯");

        expect(
            new Table([["abcdef"]], { columns: [{ width: 2 }], overflow: "truncate", ellipsis: "..." }).render()
        ).toBe("╭──╮\n│ab│\n╰──╯");
        expect(new Table([["abcdef"]], { columns: [{ width: 2 }], overflow: "truncate", ellipsis: "" }).render()).toBe(
            "╭──╮\n│ab│\n╰──╯"
        );
        expect(new Table([["界a"]], { columns: [{ width: 1 }], overflow: "truncate", ellipsis: "" }).render()).toBe(
            "╭─╮\n│ │\n╰─╯"
        );

        expect(
            new Table([["123.45"], ["1.2"]], {
                columns: [{ width: 4, align: "decimal" }],
                overflow: "wrap"
            }).render()
        ).toBe("╭────╮\n│123.│\n│ 45 │\n│ 1.2│\n╰────╯");

        expect(
            new Table([["1,50"], ["20"]], {
                columns: [{ width: 5, align: "decimal", decimalSeparator: "," }]
            }).render()
        ).toBe("╭─────╮\n│ 1,50│\n│20   │\n╰─────╯");

        expect(new Table([], { caption: "Only\nCap", notes: ["Footer note"], captionAlign: "right" }).render()).toBe(
            "       Only\n        Cap\nFooter note"
        );
        expect(() => new Table([["界"]], { maxWidth: 3 }).render()).toThrow("maximum width");
    });

    test("draws rule continuations cleanly across vertical rule modes and empty sections", () => {
        const base = new Table([[{ value: "a\nb\nc", rowSpan: 2, colSpan: 2 }, "x"], ["y"]], {
            style: "square",
            horizontalRules: "all"
        });

        expect(base.clone().configure({ verticalRules: "inner" }).render()).toBe("───┬─\na  │x\nb  ├─\nc  │y\n───┴─");
        expect(base.clone().configure({ verticalRules: "frame" }).render()).toBe(
            "┌───────┐\n│a     x│\n│b   ───┤\n│c     y│\n└───────┘"
        );
        expect(base.clone().configure({ verticalRules: "none" }).render()).toBe(
            "───────\na     x\nb   ───\nc     y\n───────"
        );

        expect(new Table([], { header: [["H"]], footer: [["F"]], horizontalRules: "frame" }).render()).toBe(
            "╭─╮\n│H│\n│F│\n╰─╯"
        );
        expect(new Table([], { header: [["H"]], footer: [["F"]], horizontalRules: "sections" }).render()).toBe(
            "╭─╮\n│H│\n├─┤\n│F│\n╰─╯"
        );
    });

    test("preserves invariants across structural row/column edits, selection, transpose, and records", () => {
        const edited = new Table([["0"], ["1"], ["2"], ["3"]], { rulesAfter: [0, 2] });
        edited.removeRows(1, 1);
        expect(edited.render()).toBe("╭─╮\n│0│\n├─┤\n│2│\n├─┤\n│3│\n╰─╯");

        edited.insertRows(1, [["x"]]);
        expect(edited.render()).toBe("╭─╮\n│0│\n├─┤\n│x│\n│2│\n├─┤\n│3│\n╰─╯");

        const sparse = new Table([["a", null, "c"]], { columns: [{ id: "left" }, { id: "mid" }, { id: "right" }] });
        sparse.removeColumns(1, 1);
        expect(sparse.columnCount).toBe(2);
        expect(sparse.getCell(0, "right").value).toBe("c");
        expect(sparse.setCell(0, "right", "updated").getCell(0, 1).value).toBe("updated");

        const spanned = new Table([[{ value: "wide", colSpan: 2 }], ["x", "y"]]);
        expect(() => spanned.insertColumns(1, [{}])).toThrow("splits");
        expect(() => spanned.removeColumns(0, 1)).toThrow("splits");

        expect(Table.fromRecords([], [{ id: "a", title: "Col" }]).render()).toBe("╭───╮\n│Col│\n╰───╯");
        expect(new Table([]).transpose().render()).toBe("");
        expect(new Table([["a", "b"]]).select({ columns: [] }).render()).toBe("");

        const mixed = new Table([[{ value: "wide", colSpan: 2 }]], {
            header: [["H1", "H2"]],
            footer: [["F1", "F2"]]
        });
        const transposed = mixed.transpose({ sections: "all" });
        expect(transposed.getCell(0, 1)).toMatchObject({ value: "wide", rowSpan: 2, colSpan: 1 });
        expect(transposed.getCell(1, 2).value).toBe("F2");

        expect(() => new Table([[{ value: bold("x") }]]).render("json")).toThrow("scalar projection");
    });

    test("exports markdown, html, csv, tsv, and json edge cases accurately", () => {
        expect(new Table([["a|b\nc`d", "e\\f"]], { header: [["H1", "H2"]] }).render("markdown")).toBe(
            "| H1 | H2 |\n| :--- | :--- |\n| a\\|b<br>c\\`d | e\\\\f |"
        );
        expect(new Table([["v"]], { align: "right" }).render("markdown")).toBe("|  |\n| ---: |\n| v |");
        expect(new Table([]).render("markdown")).toBe("");

        const html = new Table([[null, { value: '<b>&"x"\'</b>\ny', colSpan: 1 }], ["z"]], {
            caption: "A & B",
            notes: ["n1\nn2"]
        }).render("html");
        expect(html).toContain("<caption>A &amp; B</caption>");
        expect(html).toContain("&lt;b&gt;&amp;&quot;x&quot;&#39;&lt;/b&gt;<br>y");
        expect(html).toContain("<p>n1<br>n2</p>");
        expect(html).toContain("<td></td>");
    });

    test("isolates streaming errors before emitting and rejects bad or prematurely closed sinks", async () => {
        const chunks = [];
        const writable = new Writable({
            write(chunk, enc, cb) {
                chunks.push(chunk.toString());
                cb();
            }
        });

        const stream = TableStream.open(writable, {
            columns: [{ width: 4 }],
            horizontalRules: "all",
            formatValue: value => {
                if (value === "boom") {
                    throw new Error("bad cell");
                }

                return value;
            }
        });

        const ok = stream.writeRows([["ok"]]);
        const bad = stream.writeRows([["boom"]]);
        const empty = stream.writeRows([]);
        const after = stream.writeRows([["after"]]);
        const done = stream.finish();

        await ok;
        await expect(bad).rejects.toThrow("bad cell");
        await empty;
        await after;
        await done;
        writable.end();

        expect(chunks.join("")).toBe("╭────╮\n│ok  │\n├────┤\n│afte│\n│r   │\n╰────╯\n");
        expect(() => TableStream.open(writable, { columns: [{ width: 4 }] })).toThrow(UtilError);
        expect(() => TableStream.open(new Writable({ write() {} }), { columns: [{}] })).toThrow("fixed column widths");
    });
});
