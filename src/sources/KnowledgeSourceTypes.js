import createEnum from "../util/createEnum.js";

const KnowledgeSourceTypes = createEnum({
    wiki: "wiki",
    scriptDocs: "scriptDocs",
    gameDocs: "gameDocs",
    recipes: "recipes",
    questbook: "questbook"
});

export default KnowledgeSourceTypes;
