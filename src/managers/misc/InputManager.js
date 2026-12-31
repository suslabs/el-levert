import readline from "node:readline/promises";

import Manager from "../Manager.js";

import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

class InputManager extends Manager {
    static $name = "inputManager";

    constructor(enabled, inputPrompt, options) {
        super(enabled, options);

        this.prompt = inputPrompt;

        this.handleInput = this.options.handleInput;
        this.exitCommand = typeof this.options.exitCmd === "undefined" ? "exit" : this.options.exitCmd;
        this.onExit = this.options.onExit;

        this.multilinePrompt = this.options.multilinePrompt ?? "...";
        this.multilineTrigger = this.options.multilineContinuationTrigger ?? "\\";

        this._aborter = null;
        this.rl = null;

        this.loopRunning = false;
        this._handlingInput = false;
        this._stoppingPromise = null;
        this._active = false;
    }

    get active() {
        return this._active;
    }

    set active(value) {
        if (!this.enabled || this._active === value) {
            return;
        }

        this._active = value;

        if (value) {
            this.load();
        } else {
            this.unload();
        }
    }

    load() {
        if (this.loopRunning || !this._active) {
            return;
        }

        this._setupReadline();
        this._startInputLoop();
    }

    async unload() {
        this._active = false;

        if (this._stoppingPromise !== null) {
            await this._stoppingPromise;
            return;
        }

        if (!this.loopRunning) {
            return;
        }

        this._stoppingPromise = this._stopInputLoop();

        try {
            await this._stoppingPromise;
        } finally {
            this._stoppingPromise = null;
        }
    }

    _setupReadline() {
        this._aborter = new AbortController();

        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout
        });

        this.rl.on("SIGINT", () => {
            const handled = process.emit("SIGINT");

            if (!handled) {
                process.exit(130);
            }
        });

        this.rl.on("close", () => {
            if (this.loopRunning) {
                this.unload().catch(err => getLogger().error("Error while unloading input manager:", err));
            }
        });
    }

    _startInputLoop() {
        this.loopRunning = true;
        this._loopPromise = this._runInputLoop();
    }

    async _stopInputLoop() {
        this.loopRunning = false;

        this._aborter?.abort();
        this.rl?.close();

        const loopPromise = this._loopPromise;
        delete this._loopPromise;

        this.rl = null;
        this._aborter = null;

        if (!this._handlingInput && typeof loopPromise !== "undefined") {
            await loopPromise;
        }

        FunctionUtil.apply(this.onExit, this);
    }

    async _readLine(prompt) {
        return await this.rl
            .question(prompt, {
                signal: this._aborter.signal
            })
            .catch(() => {});
    }

    _processLine(line) {
        let processed = line.trimEnd();

        if (Util.empty(this.multilineTrigger)) {
            return [processed, false];
        }

        const endsWithTrigger = processed.endsWith(this.multilineTrigger);

        while (processed.endsWith(this.multilineTrigger)) {
            processed = Util.before(processed, -this.multilineTrigger.length).trimEnd();
        }

        return [processed, endsWithTrigger];
    }

    async _readMultilineInput(firstLine) {
        const input = [firstLine];
        let endsWithTrigger = true;

        while (endsWithTrigger && this.loopRunning) {
            let next = await this._readLine(this.multilinePrompt + " ");

            if (typeof next === "undefined") {
                break;
            }

            [next, endsWithTrigger] = this._processLine(next);
            input.push(next);
        }

        return input.join("\n").trim();
    }

    async _runInputLoop() {
        while (this.loopRunning) {
            let input = await this._readLine(this.prompt + " ");

            if (typeof input === "undefined") {
                continue;
            }

            const [processed, endsWithTrigger] = this._processLine(input);

            input = endsWithTrigger ? await this._readMultilineInput(processed) : processed.trimStart();
            await this._handleInput(input);
        }
    }

    async _handleInput(input) {
        if (!this._active || Util.empty(input)) {
            return;
        }

        const isExit = input === this.exitCommand;

        if (!isExit && typeof this.handleInput !== "function") {
            return;
        }

        this._handlingInput = true;

        try {
            if (isExit) {
                return await this.unload();
            }

            try {
                await this.handleInput(input);
            } catch (err) {
                getLogger().error("Error occurred while processing input:", err);
            }
        } finally {
            this._handlingInput = false;
        }
    }
}

export default InputManager;
