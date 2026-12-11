import { fmt, codeBlock } from "../../structures/text/format.js";

function getInspectorAttachOutput(info) {
    if (info == null) {
        return "";
    }

    const launchConfig = codeBlock(JSON.stringify(info.launchConfig, null, 4), "json");

    return fmt(true)`Inspector session created.
DevTools: ${info.devtoolsUrl}
Target List: ${info.listUrl}
WebSocket: ${info.websocketUrl}
UUID: ${info.uuid}
VS Code launch.json:
${launchConfig}`;
}

export default getInspectorAttachOutput;
