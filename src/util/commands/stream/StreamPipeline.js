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

        const steps = rawSteps.map(step => StreamStep.parse(step.text, step.start));
        return new this(steps);
    }

    static getReferencedTags(pipelineText) {
        if (!Util.nonemptyString(pipelineText)) {
            return [];
        }

        const pipeline = this._tryParse(pipelineText);

        if (pipeline === null) {
            return [];
        }

        const refs = [];

        for (const step of pipeline.steps) {
            const ref = step.getReferencedTag();

            if (ref !== null && !refs.includes(ref)) {
                refs.push(ref);
            }
        }

        return refs;
    }

    static renameTag(pipelineText, oldName, newName) {
        if (!Util.nonemptyString(pipelineText)) {
            return { text: pipelineText, changed: false };
        }

        const pipeline = this._tryParse(pipelineText);

        if (pipeline === null) {
            return { text: pipelineText, changed: false };
        }

        const target = oldName.toLowerCase(),
            spans = pipeline.steps.filter(step => {
                return step.getReferencedTag() === target && step.nameStart !== null && step.nameEnd !== null;
            });

        if (Util.empty(spans)) {
            return { text: pipelineText, changed: false };
        }

        let text = pipelineText;

        for (let i = spans.length - 1; i >= 0; i--) {
            const { nameStart, nameEnd } = spans[i];
            text = text.slice(0, nameStart) + newName + text.slice(nameEnd);
        }

        return { text, changed: text !== pipelineText };
    }

    constructor(steps = []) {
        this.steps = steps;
    }

    async execute(input = "", options) {
        options = ObjectUtil.guaranteeObject(options);

        for (let i = 0; i < this.steps.length; i++) {
            input = await this.steps[i].execute(input, options, i, input);
        }

        return input;
    }

    static _quotes = ['"', "'"];
    static _stepDelimiters = [">", "|"];

    static _tryParse(pipelineText) {
        try {
            return this.parse(pipelineText);
        } catch (err) {
            if (err.name === "TagError") {
                return null;
            }

            throw err;
        }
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
            } else if (this._quotes.includes(char)) {
                quoteChar = char;
            } else if (this._stepDelimiters.includes(char)) {
                steps.push({ text: pipelineText.slice(start, i), start });
                start = i + 1;
            }
        }

        steps.push({ text: pipelineText.slice(start), start });

        if (steps.some(step => Util.empty(step.text.trim()))) {
            throw new TagError("Empty step in pipeline");
        }

        return steps;
    }
}

export default StreamPipeline;
