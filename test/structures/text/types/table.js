import Table from "../../../../src/structures/text/table/Table.js";
import { bold, table } from "../../../../src/structures/text/format.js";

table([[bold("Item")]], { header: [["Name"]], maxWidth: 30, language: "lua" }).render(true);
table(new Table([[1]]), { language: "lua" }).render(false);

// @ts-expect-error Presentation belongs to the captured model.
table(new Table(), { maxWidth: 30 });

// @ts-expect-error The old column-map input is not a table or ordered rows.
table({ item: "Name" }, { item: ["Tin"] });
