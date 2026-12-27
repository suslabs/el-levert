import TypeTester from "../../../util/TypeTester.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class InspectorPacketParser {
    static parse(msg) {
        if (msg instanceof Buffer) {
            msg = msg.toString("utf-8");
        }

        if (typeof msg !== "string") {
            return null;
        }

        const packet = ObjectUtil.parseJson(msg);
        return TypeTester.isPlainObject(packet) ? packet : null;
    }
}

export default InspectorPacketParser;
