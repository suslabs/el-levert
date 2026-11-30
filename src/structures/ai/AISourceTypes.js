import createEnum from "../../util/createEnum.js";

const AISourceTypes = createEnum({
    wiki: "wiki",
    scriptDocs: "scriptDocs",
    gameDocs: "gameDocs"
});

export default AISourceTypes;
