import axios from "axios";

import VM from "../VM.js";

import ReturnCodes from "./ReturnCodes.js";

import { getConfig } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import VMError from "../../errors/VMError.js";

class ExternalVM extends VM {
    static $name = "externalVM";
    static VMname = "judge0";
    static loadPriority = 3;

    static defaultBaseUrl = "http://localhost:2358/submissions/";
    static pollInterval = 200;
    static pollTimeoutMultiplier = 2;
    static requestTimeout = 10 * Util.durationMillis.second;

    constructor(enabled = true, options) {
        super(enabled, options);

        this.memLimit = Util.normalizeLimit(getConfig().vm.otherMemLimit);
        this.timeLimit = Util.normalizeLimit(getConfig().vm.otherTimeLimit);

        this.codes = ReturnCodes;

        this.base = this.options.baseUrl ?? ExternalVM.defaultBaseUrl;
        this.submitUrl = "?base64_encoded=false&wait=false";
        this.statusUrl = "?base64_encoded=false&fields=status_id";
        this.outputUrl = "?base64_encoded=true&fields=stdout,stderr,compile_output";

        this._activeControllers = new Set();
    }

    load() {}

    unload() {
        const unloadError = new VMError("ExternalVM is unloading");

        for (const controller of [...this._activeControllers]) {
            controller.abort(unloadError);
        }

        this._activeControllers.clear();
    }

    getDisabledMessage() {
        return "External language evaluation is disabled";
    }

    async submit(code, lang, stdin) {
        const data = {
            source_code: code,
            language_id: lang
        };

        if (this.memLimit !== -1) {
            data.memory_limit = this.memLimit;
        }

        if (this.timeLimit !== -1) {
            data.wall_time_limit = this.timeLimit / Util.durationMillis.second;
        }

        if (typeof stdin !== "undefined") {
            data.stdin = stdin;
        }

        let res;

        try {
            res = await axios.post(this.base + this.submitUrl, data, {
                timeout: ExternalVM.requestTimeout
            });
        } catch (err) {
            if (typeof err.response !== "undefined") {
                const errData = err.response.data;

                let errText;

                if (typeof errData === "undefined") {
                    errText = err.message;
                } else if (err.response.status !== 422 && typeof errData?.error !== "undefined") {
                    errText = errData.error;
                } else {
                    errText = JSON.stringify(errData);
                }

                if (err.response.status === 422) {
                    throw new VMError(errText, { status: 422, validation: true });
                } else {
                    throw new VMError(errText);
                }
            }

            throw err;
        }

        return res.data.token;
    }

    checkCode(token) {
        const controller = new AbortController();
        this._activeControllers.add(controller);

        return new Promise((resolve, reject) => {
            let pollTimer = null,
                timeoutTimer = null;

            let settled = false;

            const cleanup = () => {
                settled = true;
                this._activeControllers.delete(controller);

                if (pollTimer !== null) {
                    clearTimeout(pollTimer);
                    pollTimer = null;
                }

                if (timeoutTimer !== null) {
                    clearTimeout(timeoutTimer);
                    timeoutTimer = null;
                }
            };

            const onAbort = () => {
                if (settled) {
                    return;
                }

                cleanup();
                reject(controller.signal.reason ?? new VMError("check aborted"));
            };

            controller.signal.addEventListener("abort", onAbort, { once: true });

            const poll = async () => {
                try {
                    const res = await axios.get(HTTPUtil.joinUrl(this.base, token, this.statusUrl), {
                        timeout: ExternalVM.requestTimeout,
                        signal: controller.signal
                    });

                    if (settled) {
                        return;
                    }

                    const status = res.data.status_id;

                    if (!ReturnCodes.pending.has(status)) {
                        controller.signal.removeEventListener("abort", onAbort);
                        cleanup();
                        resolve(status);

                        return;
                    }

                    pollTimer = setTimeout(poll, ExternalVM.pollInterval);
                    pollTimer.unref();
                } catch (err) {
                    if (settled) {
                        return;
                    }

                    controller.signal.removeEventListener("abort", onAbort);
                    cleanup();
                    reject(err);
                }
            };

            pollTimer = setTimeout(poll, ExternalVM.pollInterval);
            pollTimer.unref();

            if (this.timeLimit !== -1) {
                timeoutTimer = setTimeout(() => {
                    const timeoutError = new VMError("check timed out");
                    controller.abort(timeoutError);
                }, this.timeLimit * ExternalVM.pollTimeoutMultiplier);
                timeoutTimer.unref();
            }
        });
    }

    async getOutput(token) {
        const res = await axios.get(HTTPUtil.joinUrl(this.base, token, this.outputUrl), {
                timeout: ExternalVM.requestTimeout
            }),
            data = res.data ?? {};

        return {
            stdout: Buffer.from(data.stdout ?? "", "base64").toString("utf-8"),
            stderr: Buffer.from(data.stderr ?? "", "base64").toString("utf-8"),
            compileOutput: Buffer.from(data.compile_output ?? "", "base64").toString("utf-8")
        };
    }

    async runScript(code, lang, stdin) {
        const token = await this.submit(code, lang, stdin),
            resCode = await this.checkCode(token);

        const output = await this.getOutput(token);
        return [output, resCode];
    }
}

export default ExternalVM;
