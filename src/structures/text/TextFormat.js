import { TextFormats } from "./TextFormats.js";
import TextWriter from "./TextWriter.js";

class TextFormat {
    static $name = TextFormats.plain;

    static operations = Object.freeze({});

    createWriter(binding) {
        return new TextWriter(binding);
    }

    writeLiteral(text) {
        return text;
    }
}

export default TextFormat;
