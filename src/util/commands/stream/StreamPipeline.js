import StreamStep from "../../../structures/stream/StreamStep.js";

import Util from "../../Util.js";
import ObjectUtil from "../../ObjectUtil.js";

import TagError from "../../../errors/TagError.js";

class StreamPipeline {
    static maxSteps = 30;

    static parse(pipelineText) {
        if (!Util.nonemptyString(pipelineText)) {
            throw new TagError("Pipeline is empty");
        }

        const rawSteps = this._splitPipeline(pipelineText);

        if (Util.empty(rawSteps)) {
            throw new TagError("Pipeline is empty");
        }

        if (rawSteps.length > this.maxSteps) {
            throw new TagError(`Pipeline exceeds maximum of ${this.maxSteps} steps`);
        }

        const steps = rawSteps.map(step => StreamStep.parse(step));
        return new this(steps);
    }

    constructor(steps = []) {
        this.steps = steps;
    }

    async execute(input = "", options = {}) {
        options = ObjectUtil.guaranteeObject(options);

        for (let i = 0; i < this.steps.length; i++) {
            input = await this.steps[i].execute(input, options, i, input);
        }

        return input;
    }

    static _splitPipeline(pipelineText) {
        const steps = [];

        let start = 0;

        let quoteChar = null;

        for (let i = 0; i < pipelineText.length; i++) {
            const char = pipelineText[i];

            if (quoteChar !== null) {
                if (char === "\\") {
                    i++;
                } else if (char === quoteChar) {
                    quoteChar = null;
                }
            } else if (char === '"' || char === "'") {
                quoteChar = char;
            } else if (char === ">" || char === "|") {
                steps.push(pipelineText.slice(start, i).trim());
                start = i + 1;
            }
        }

        steps.push(pipelineText.slice(start).trim());

        if (steps.some(Util.empty)) {
            throw new TagError("Empty step in pipeline");
        }

        return steps;
    }
}

export default StreamPipeline;
