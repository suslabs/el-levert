import { fmt, bold, code, codeBlock, duration, keyValues, paragraphs } from "../../structures/text/format.js";

function getInspectorAttachOutput(info) {
    if (info == null) {
        return "";
    }

    const header =
        info.connectTimeout > 0
            ? fmt`${bold("Inspector session created.")} You have ${bold(duration(info.connectTimeout))} to connect.`
            : bold("Inspector session created.");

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

    return paragraphs([header, details]);
}

export default getInspectorAttachOutput;
