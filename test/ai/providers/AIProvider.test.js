import { describe, expect, test } from "vitest";

import AIProvider from "../../../src/ai/providers/AIProvider.js";

import AIError from "../../../src/errors/AIError.js";

describe("AIProvider", () => {
    test("validates the name and inherited provider methods in order", () => {
        class Named extends AIProvider {
            static $name = "test";
        }

        class RequestProvider extends Named {
            buildRequest() {}
        }

        class ResponseProvider extends RequestProvider {
            parseResponse() {}
        }

        expect(() => new AIProvider()).toThrow("AI provider must have a name");
        expect(() => new Named()).toThrow("Child class must have a buildRequest function");
        expect(() => new RequestProvider()).toThrow("Child class must have a parseResponse function");
        expect(() => new ResponseProvider()).toThrow("Child class must have a readStream function");
        expect(() => new ResponseProvider()).toThrow(AIError);
    });
});
