import createEnum from "../../util/createEnum.js";

const TagContentTypes = createEnum({
    scriptJavascript: "application/javascript",
    scriptTextJavascript: "text/javascript",
    scriptTypescript: "application/typescript",
    scriptTextTypescript: "text/typescript",
    scriptXTypescript: "text/x-typescript",
    plainText: "text/plain",
    json: "application/json",
    binaryOctetStream: "application/octet-stream"
});

const scriptContentTypes = [
        TagContentTypes.scriptJavascript,
        TagContentTypes.scriptTextJavascript,
        TagContentTypes.scriptTypescript,
        TagContentTypes.scriptTextTypescript,
        TagContentTypes.scriptXTypescript
    ],
    textContentTypes = [TagContentTypes.plainText, TagContentTypes.json],
    binaryContentTypes = [TagContentTypes.binaryOctetStream];

const binaryExtensions = ["", ".bin"];
const fileContentTypes = scriptContentTypes.concat(textContentTypes, binaryContentTypes);

export {
    TagContentTypes,
    scriptContentTypes,
    textContentTypes,
    binaryContentTypes,
    binaryExtensions,
    fileContentTypes
};
