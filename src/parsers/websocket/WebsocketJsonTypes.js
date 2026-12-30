import CommandTypeNames from "../command/type/CommandTypeNames.js";

const WebsocketJsonTypes = Object.freeze({
    [CommandTypeNames.string]: "string",
    [CommandTypeNames.integer]: "integer",
    [CommandTypeNames.number]: "number",
    [CommandTypeNames.boolean]: "boolean",
    [CommandTypeNames.script]: "string",
    [CommandTypeNames.array]: "array",
    [CommandTypeNames.object]: "object",
    [CommandTypeNames.group]: "object"
});

export default WebsocketJsonTypes;
