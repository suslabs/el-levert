import WebTool from "./WebTool.js";

import AIPhases from "../../../structures/ai/AIPhases.js";

import { getClient } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import HTTPUtil from "../../../util/vm/HTTPUtil.js";
import ToolParams from "../../../util/ai/ToolParams.js";

import AIError from "../../../errors/AIError.js";

class HttpRequestTool extends WebTool {
    static methods = ["GET", "HEAD"];

    static info = {
        name: "http_request",
        emoji: "📡",
        phase: AIPhases.fetching,
        description: "GET/HEAD an API or user-owned endpoint (JSON/text). Not for web pages: use fetch_web_page.",
        parameters: ToolParams.object(
            {
                method: ToolParams.string("HTTP method.", { enum: HttpRequestTool.methods }),
                url: ToolParams.string("Absolute API URL."),
                headers: {
                    type: "array",
                    items: ToolParams.object(
                        {
                            name: ToolParams.string("Header name."),
                            value: ToolParams.string("Header value.")
                        },
                        ["name", "value"]
                    ),
                    description: "Request headers."
                }
            },
            ["url"]
        )
    };

    static maxBodyLength = 6000;

    getStatus(args) {
        return `Requesting ${this.formatHost(args.url)}`;
    }

    async execute(args, session) {
        const url = await this.resolveUrl(args.url),
            method = String(args.method ?? "GET").toUpperCase();

        const aiManager = getClient().aiManager;

        if (!HttpRequestTool.methods.includes(method)) {
            throw new AIError(`${method} requests aren't allowed; only ${HttpRequestTool.methods.join(" and ")}`);
        } else if (aiManager.router.endpoints.some(endpoint => HTTPUtil.getHost(endpoint) === HTTPUtil.getHost(url))) {
            throw new AIError("That endpoint is reserved");
        }

        const headers = {
            accept: "application/json, text/plain;q=0.9"
        };

        for (const header of ArrayUtil.guaranteeArray(args.headers, null, true)) {
            headers[header.name] = header.value;
        }

        const res = await aiManager.http.request({
            url,
            method: method.toLowerCase(),
            headers,
            responseType: "text",
            transformResponse: data => data,
            timeout: session.toolTimeout(),
            validateStatus: () => true
        });

        const contentType = HTTPUtil.getContentType(res.headers);

        if (contentType.includes("text/html")) {
            throw new AIError("This URL returned an HTML web page; use fetch_web_page", res.status);
        }

        const body = this._parseBody(String(res.data ?? ""), contentType);

        return {
            source: url,
            status: res.status,
            contentType,
            body
        };
    }

    _parseBody(text, contentType) {
        if (text.length > HttpRequestTool.maxBodyLength || !contentType.includes("json")) {
            return Util.trimString(text, HttpRequestTool.maxBodyLength);
        }

        return ObjectUtil.parseJson(text, text);
    }
}

export default HttpRequestTool;
