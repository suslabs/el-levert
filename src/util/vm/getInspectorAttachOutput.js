import { bold, code, codeBlock, keyValues, paragraphs } from "../../structures/text/format.js";

function getInspectorAttachOutput(info) {
    if (info == null) {
        return "";
    }

    const details = keyValues(
        [
            ["DevTools", code(info.devtoolsUrl)],
            ["Target List", code(info.listUrl)],
            ["WebSocket", code(info.websocketUrl)],
            ["UUID", code(info.uuid)],
            ["VS Code launch.json", codeBlock(JSON.stringify(info.launchConfig, null, 4), "json")]
        ],
        { boldLabels: true }
    );

    return paragraphs([bold("Inspector session created."), details]);
}

export default getInspectorAttachOutput;
