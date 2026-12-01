import { describe, expect, test } from "vitest";

import PacketParser from "../../src/gateway/PacketParser.js";

import PacketError from "../../src/errors/PacketError.js";

import Opcodes from "../../src/structures/gateway/Opcodes.js";
import Packet from "../../src/structures/gateway/packets/Packet.js";
import ClientPacket from "../../src/structures/gateway/packets/ClientPacket.js";
import IdentifyPacket from "../../src/structures/gateway/packets/IdentifyPacket.js";
import ServerPacket from "../../src/structures/gateway/packets/ServerPacket.js";

describe("gateway packets", () => {
    test("guards packet data to an object", () => {
        const packet = new IdentifyPacket(null, null);

        expect(packet.data).toEqual({});
    });

    test("parses control packet data as an object", () => {
        const envelope = PacketParser.decode(JSON.stringify({ op: Opcodes.IDENTIFY, data: null }));
        const packet = PacketParser.parse(envelope);

        expect(packet.data).toEqual({});
    });

    test("rejects invalid control packet JSON", () => {
        expect(() => PacketParser.decode("{")).toThrowError(expect.objectContaining({ ref: "{" }));
    });

    test.each([[1], [null], [[]]])("rejects non-object packet envelope %j", value => {
        expect(() => PacketParser.decode(JSON.stringify(value))).toThrowError(
            expect.objectContaining({ name: "PacketError", ref: value })
        );
    });

    test("rejects control packets without a numeric opcode", () => {
        expect(() => PacketParser.parse({ op: "1" })).toThrowError(
            expect.objectContaining({ name: "PacketError", ref: "1" })
        );
    });

    test("rejects unknown opcodes with a packet error", () => {
        expect(() => PacketParser.parse({ op: 999999 })).toThrowError(
            expect.objectContaining({ name: "PacketError", ref: 999999 })
        );
    });

    test("requires packet classes to define a static opcode", () => {
        class MissingOpPacket extends Packet {}

        expect(() => new MissingOpPacket().serialize()).toThrow(PacketError);
    });

    test("rejects server packets that declare a client handler", () => {
        class InvalidServerPacket extends ServerPacket {
            static op = Opcodes.IDENTIFY;

            handleClient() {}
        }

        try {
            new InvalidServerPacket();
        } catch (err) {
            expect(err).toBeInstanceOf(PacketError);
            expect(err.ref).toBe(InvalidServerPacket);
            return;
        }

        throw new Error("Expected InvalidServerPacket to throw PacketError");
    });

    test("allows client packets to inherit the base handleServer stub", () => {
        class ValidClientPacket extends ClientPacket {
            static op = Opcodes.CONNECT;

            handleClient() {}
        }

        expect(() => new ValidClientPacket()).not.toThrow();
    });

    test("rejects client packets that declare a server handler", () => {
        class InvalidClientPacket extends ClientPacket {
            static op = Opcodes.CONNECT;

            handleServer() {}
        }

        try {
            new InvalidClientPacket();
        } catch (err) {
            expect(err).toBeInstanceOf(PacketError);
            expect(err.ref).toBe(InvalidClientPacket);
            return;
        }

        throw new Error("Expected InvalidClientPacket to throw PacketError");
    });

    test("allows server packets to inherit the base handleClient stub", () => {
        class ValidServerPacket extends ServerPacket {
            static op = Opcodes.IDENTIFY;

            handleServer() {}
        }

        expect(() => new ValidServerPacket()).not.toThrow();
    });
});
