import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";

const AIUtil = Object.freeze({
    getText: parts => {
        return parts
            .filter(part => typeof part.text === "string" && !part.thought)
            .map(part => part.text)
            .join("");
    },

    getCalls: parts => {
        return parts
            .filter(part => typeof part.functionCall !== "undefined")
            .map(part => ({ ...part.functionCall, args: ObjectUtil.guaranteeObject(part.functionCall.args) }));
    },

    createResponse: (call, res) => {
        const functionResponse = { name: call.name, response: res };

        if (typeof call.id !== "undefined") {
            functionResponse.id = call.id;
        }

        return { functionResponse };
    },

    getForcedTool: body => {
        const calling = body.toolConfig?.functionCallingConfig;

        if (calling?.mode !== "ANY") {
            return null;
        }

        const name = Util.first(calling.allowedFunctionNames);
        return typeof name === "string" ? name : null;
    },

    normalizeQuery: query => query.trim().replace(/\s+/g, " ").toLowerCase(),

    pageChars: {
        default: 5000,
        min: 500,
        max: 8000
    },

    pageText: (text, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const offset = Math.max(options.offset ?? 0, 0),
            maxChars = Util.clamp(
                options.maxChars ?? AIUtil.pageChars.default,
                AIUtil.pageChars.min,
                AIUtil.pageChars.max
            );

        const end = offset + maxChars;

        return {
            text: text.slice(offset, end),
            offset,
            nextOffset: end < text.length ? end : null,
            totalChars: text.length
        };
    },

    formatElapsed: startTime => {
        return `${Util.formatNumber(Util.timeDelta(Date.now(), startTime))} ms`;
    }
});

export default AIUtil;
