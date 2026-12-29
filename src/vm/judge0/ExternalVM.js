import axios from "axios";

import ReturnCodes from "./ReturnCodes.js";

import { getConfig } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import VMError from "../../errors/VMError.js";

class ExternalVM {
    static $name = "externalVM";
    static loadPriority = 3;

    constructor() {
        this.memLimit = Util.normalizeLimit(getConfig().otherMemLimit);
        this.timeLimit = Util.normalizeLimit(getConfig().otherTimeLimit);

        this.codes = ReturnCodes;

        this.base = "http://localhost:2358/submissions/";
        this.submitUrl = "?base64_encoded=false&wait=false";
        this.statusUrl = "?base64_encoded=false&fields=status_id";
        this.outputUrl = "?base64_encoded=true&fields=stdout,stderr,compile_output,exit_code";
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
            data.wall_time_limit = this.timeLimit;
        }

        if (typeof stdin !== "undefined") {
            data.stdin = stdin;
        }

        let res;

        try {
            res = await axios.post(this.base + this.submitUrl, data);
        } catch (err) {
            if (typeof err.response !== "undefined") {
                const data = err.response.data;

                if (err.response.status === 422) {
                    throw new VMError(JSON.stringify(data));
                } else {
                    throw new VMError(data?.error ?? JSON.stringify(data));
                }
            }

            throw err;
        }

        return res.data.token;
    }

    checkCode(token) {
        return new Promise((resolve, reject) => {
            let pollTimer = null,
                timeoutTimer = null;

            let settled = false;

            const cleanup = () => {
                settled = true;

                if (pollTimer !== null) {
                    clearTimeout(pollTimer);
                    pollTimer = null;
                }

                if (timeoutTimer !== null) {
                    clearTimeout(timeoutTimer);
                    timeoutTimer = null;
                }
            };

            const poll = async () => {
                try {
                    const res = await axios.get(HTTPUtil.joinUrl(this.base, token, this.statusUrl)),
                        status = res.data.status_id;

                    if (settled) {
                        return;
                    }

                    if (!ReturnCodes.pending.has(status)) {
                        cleanup();
                        resolve(status);

                        return;
                    }

                    pollTimer = setTimeout(poll, 200);
                } catch (err) {
                    if (settled) {
                        return;
                    }

                    cleanup();
                    reject(err);
                }
            };

            pollTimer = setTimeout(poll, 200);

            if (this.timeLimit !== -1) {
                timeoutTimer = setTimeout(() => {
                    cleanup();
                    reject(new VMError("check timed out"));
                }, this.timeLimit * 2000);
            }
        });
    }

    async getOutput(token) {
        const data = (await axios.get(HTTPUtil.joinUrl(this.base, token, this.outputUrl))).data ?? {};

        return {
            stdout: Buffer.from(data.stdout ?? "", "base64").toString("utf-8"),
            stderr: Buffer.from(data.stderr ?? "", "base64").toString("utf-8"),
            compileOutput: Buffer.from(data.compile_output ?? "", "base64").toString("utf-8")
        };
    }

    async runScript(code, lang, stdin) {
        const token = await this.submit(code, lang, stdin),
            resCode = await this.checkCode(token);

        return [await this.getOutput(token), resCode];
    }
}

export default ExternalVM;
