import TextWriter from "./TextWriter.js";

class TextFormat {
    static operations = Object.freeze({});

    writeLiteral(text) {
        return text;
    }

    createWriter(mode, emit, emitLiteral, plain) {
        return new TextWriter(this, mode, emit, emitLiteral, plain);
    }
}

export default TextFormat;
