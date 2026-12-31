import Util from "../../../util/Util.js";
import Codegen from "../../../util/vm/Codegen.js";

const name = `ExitError__${Util.randomString(16)}`;

const ctor = Codegen.function(
    "constructor",
    ["exitData"],
    [
        Codegen.call("super", 'typeof exitData === "undefined" ? "" : JSON.stringify(exitData)'),
        Codegen.assignment(Codegen.access(["this", "name"]), Codegen.access(["this", "constructor", "name"]))
    ].join("\n"),
    { class: true }
);

const _class = Codegen.class(name, "Error", ctor),
    ExitError = Codegen.getObject(_class);

export default ExitError;
