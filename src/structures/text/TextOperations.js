import CoreTextOperations from "./CoreTextOperations.js";
import DiscordTextOperations from "./formats/DiscordTextOperations.js";

const TextOperations = Object.freeze({ ...CoreTextOperations, ...DiscordTextOperations });

export default TextOperations;
