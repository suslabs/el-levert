import { createHash, generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Agent } from "node:https";

import { jwtVerify } from "jose";
import { afterEach, describe, expect, test } from "vitest";

import "../../../setupGlobals.js";

import VMRequestAuth from "../../../src/vm/isolated-vm/VMRequestAuth.js";

import VMRequestHeaders from "../../../src/vm/isolated-vm/VMRequestHeaders.js";

import Util from "../../../src/util/Util.js";

import createHttpStubServer from "../../helpers/httpStubServer.js";
import {
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    executeCommand,
    executeCliCommand,
    getCliCommand,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";

const botName = "Signing Test Bot";
const tokenHeader = "x-levert-request-auth";
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const httpPrivateKey = privateKey.export({ type: "pkcs8", format: "pem" });
const httpPublicKey = publicKey.export({ type: "spki", format: "pem" });

let runtime;
let api;
let otherApi;
let agent;

async function setup(signingEnabled = true, config = {}) {
    const key = await readFile(new URL("../../helpers/fixtures/localhost-test-key.pem", import.meta.url));
    const cert = await readFile(new URL("../../helpers/fixtures/localhost-test-cert.pem", import.meta.url));
    const requests = [];
    const otherRequests = [];

    const receive = ({ req, rawBody }) => {
        requests.push({ method: req.method, url: req.url, headers: req.headers, rawBody });
        return "ok";
    };

    otherApi = await createHttpStubServer({
        "/receive": ({ req, rawBody }) => {
            otherRequests.push({ method: req.method, url: req.url, headers: req.headers, rawBody });
            return "ok";
        }
    });

    api = await createHttpStubServer(
        {
            "/receive": receive,
            "/redirect": request => {
                receive(request);
                return {
                    statusCode: 307,
                    headers: { location: `${otherApi.url}/receive` }
                };
            },
            "/see-other": request => {
                receive(request);
                return {
                    statusCode: 303,
                    headers: { location: `${otherApi.url}/receive` }
                };
            }
        },
        { tls: { key, cert } }
    );

    runtime = await createCommandRuntime({
        loadHandlers: true,
        loadVMs: true,
        config: {
            botName,
            vm: {
                memLimit: 64,
                timeLimit: 5 * Util.durationMillis.second,
                http: { signingEnabled, httpPublicKey }
            },
            ...config
        },
        auth: { httpPrivateKey }
    });

    const httpClient = (await import("../../../src/vm/isolated-vm/classes/FakeHTTP.js")).FakeHTTP.client;

    agent = new Agent({ ca: cert });
    httpClient.defaults.httpsAgent = agent;

    return { requests, otherRequests };
}

function requestStatus(config) {
    return `http.request(${JSON.stringify(config)}).status`;
}

async function verifyRequest(request, origin, options) {
    const token = request.headers[tokenHeader];
    const out = await jwtVerify(token, publicKey, {
        algorithms: ["EdDSA"],
        typ: "levert-request+jwt",
        issuer: botName,
        requiredClaims: ["exp", "jti", "r", "s"],
        ...options
    });
    const claims = out.payload;

    const url = new URL(request.url, origin);
    const bodyDigest = createHash("sha256").update(request.rawBody).digest("base64url");
    const digest = createHash("sha256").update(`${request.method}\n${url.href}\n${bodyDigest}`).digest("base64url");

    expect(claims.r).toBe(digest);
    expect(request.headers["x-levert-bot-name"]).toBe(encodeURIComponent(claims.iss));
    expect(request.headers["x-leveret-request-id"]).toBe(claims.jti);
    expect(request.headers["x-leveret-source"]).toBe(claims.s === "t" ? "tag" : "eval");
    expect(request.headers["x-leveret-discord-user"]).toBe(claims.sub);
    expect(request.headers["x-leveret-tag"]).toBe(
        typeof claims.t === "string" ? encodeURIComponent(claims.t) : undefined
    );
    expect(request.headers["x-leveret-tag-owner"]).toBe(claims.o);

    const timestamp = Math.floor(Date.parse(request.headers["x-leveret-timestamp"]) / Util.durationMillis.second);
    expect(claims.exp - timestamp).toBe(5 * Util.durationSeconds.minute);

    return claims;
}

afterEach(async () => {
    await cleanupRuntime(runtime);
    agent?.destroy();
    await api?.close();
    await otherApi?.close();

    runtime = null;
    api = null;
    otherApi = null;
    agent = null;
}, 20000);

describe("VM HTTP request authentication", () => {
    test("signs actual eval requests and attests the inner tag for nested execution", async () => {
        const { requests } = await setup();
        const evalCmd = getCommand(runtime, "eval");
        const tagCmd = getCommand(runtime, "tag");
        const author = createDiscordUser({ id: "request-user" });

        const script = requestStatus({
            url: `${api.url}/receive?path=a%2Fb#local`,
            params: { q: "hé + &" },
            method: "post",
            data: { text: "café" },
            headers: {
                Authorization: "Bearer app-credential",
                "x-LEVERT-request-AUTH": "script-supplied",
                "X-Leveret-Discord-User": "script-user",
                "X-Leveret-Tag": "script-tag",
                "X-Leveret-Tag-Owner": "script-owner"
            }
        });

        const msg = createCommandMessage(`%eval ${script}`, { author });
        await expect(executeCommand(evalCmd, script, { msg })).resolves.toMatchObject({ data: "200" });

        const [evalRequest] = requests;
        const evalClaims = await verifyRequest(evalRequest, api.url);

        expect(evalRequest.rawBody.toString()).toBe('{"text":"café"}');
        expect(new URL(evalRequest.url, api.url).searchParams.get("q")).toBe("hé + &");
        expect(evalRequest.headers.authorization).toBe("Bearer app-credential");
        expect(evalClaims).toEqual({
            iss: botName,
            r: expect.any(String),
            s: "e",
            sub: author.id,
            exp: expect.any(Number),
            jti: expect.any(String)
        });
        await expect(
            verifyRequest(evalRequest, api.url, { currentDate: new Date(evalClaims.exp * Util.durationMillis.second) })
        ).rejects.toMatchObject({ code: "ERR_JWT_EXPIRED" });

        const inner = `http.request({ url: "${api.url}/receive", method: "post", data: new Uint8Array([0, 254, 255]) }).status`;
        await addTag(runtime, "signed-inner", inner, "inner-owner", { type: "ivm" });
        await addTag(runtime, "signed-outer", "util.executeTagSafe('signed-inner')", "outer-owner", { type: "ivm" });
        await executeCommand(tagCmd, "signed-outer", {
            msg: createCommandMessage("%tag signed-outer", { author })
        });

        expect(requests).toHaveLength(2);
        const [, tagRequest] = requests;
        const tagClaims = await verifyRequest(tagRequest, api.url);

        expect([...tagRequest.rawBody]).toEqual([0, 254, 255]);
        expect(tagClaims).toMatchObject({
            s: "t",
            sub: author.id,
            t: "signed-inner",
            o: "inner-owner"
        });
        expect(tagClaims.jti).not.toBe(evalClaims.jti);

        await addTag(runtime, "signed-inline", "util.executeTag('signed-inner')", "inline-owner", { type: "ivm" });
        await executeCommand(tagCmd, "signed-inline", {
            msg: createCommandMessage("%tag signed-inline", { author })
        });

        const inlineClaims = await verifyRequest(requests.at(-1), api.url);
        expect(inlineClaims).toMatchObject({ s: "t", sub: author.id, t: "signed-inline", o: "inline-owner" });
    }, 20000);

    test("omits Discord attribution for CLI and WebSocket eval", async () => {
        const { requests } = await setup(true, {
            features: {
                cliCommands: true,
                websocket: true
            }
        });
        const cli = getCliCommand(runtime, "vm_eval");
        const websocket = runtime.client.websocketCommandManager.searchCommands("vm_eval");
        const code = `msg.author.id + ":" + ${requestStatus({ url: `${api.url}/receive` })}`;

        await expect(executeCliCommand(cli, `${code} --author-id 222`)).resolves.toBe("222:200");
        await expect(websocket.execute({ args: { code, msg: { author: { id: "333" } } } })).resolves.toEqual({
            output: "333:200"
        });

        expect(requests).toHaveLength(2);

        for (const request of requests) {
            const claims = await verifyRequest(request, api.url);
            expect(claims.sub).toBeUndefined();
        }
    });

    test("signs redirect hops with the method and body Axios actually sends", async () => {
        const { requests, otherRequests } = await setup();
        const vm = runtime.client.tagVM;
        const msg = createCommandMessage("emulated", { author: createDiscordUser({ id: "emulated-user" }) });
        const options = { method: "post", data: { body: "payload" }, headers: { Authorization: "Bearer app" } };
        const keep = requestStatus({ ...options, url: `${api.url}/redirect` });
        const change = requestStatus({ ...options, url: `${api.url}/see-other` });

        await expect(vm.runScript(keep, { msg })).resolves.toBe("200");
        await expect(vm.runScript(change, { msg })).resolves.toBe("200");

        const [initial, rewrite] = requests;
        const [forwarded, rewritten] = otherRequests;
        const claims = await verifyRequest(initial, api.url);
        await verifyRequest(rewrite, api.url);
        const nextClaims = await verifyRequest(forwarded, otherApi.url);
        await verifyRequest(rewritten, otherApi.url);

        expect(claims.sub).toBeUndefined();
        expect(nextClaims.jti).not.toBe(claims.jti);
        expect(forwarded.method).toBe("POST");
        expect(forwarded.rawBody).toEqual(initial.rawBody);
        expect(forwarded.headers.authorization).toBeUndefined();
        expect(rewritten.method).toBe("GET");
        expect(rewritten.rawBody).toHaveLength(0);

        const noFollow = requestStatus({ url: `${api.url}/redirect`, maxRedirects: 0 });
        await expect(vm.runScript(noFollow, { msg })).resolves.toBe("307");
        expect(otherRequests).toHaveLength(2);
    }, 20000);

    test("signs multipart bytes and the normalized request target while preserving Basic auth", async () => {
        const { otherRequests } = await setup();
        const vm = runtime.client.tagVM;
        const msg = createCommandMessage("multipart");
        const url = new URL("/receive?", otherApi.url);
        url.username = "script";
        url.password = "credential";

        const script = requestStatus({
            url: url.href,
            method: "post",
            data: { text: "café" },
            headers: { "Content-Type": "multipart/form-data", Host: "virtual.example" }
        });

        await expect(vm.runScript(script, { msg })).resolves.toBe("200");

        const [request] = otherRequests;
        await verifyRequest(request, otherApi.url);
        expect(request.url).toBe("/receive");
        expect(request.headers.host).toBe("virtual.example");
        expect(request.headers.authorization).toBe(`Basic ${Buffer.from("script:credential").toString("base64")}`);
        expect(request.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
        expect(request.rawBody.toString()).toContain("café");

        const withParams = requestStatus({ url: url.href, params: { q: "item" } });
        await expect(vm.runScript(withParams, { msg })).resolves.toBe("200");
        const query = otherRequests.at(-1);
        expect(query.url).toBe("/receive?q=item");
        await verifyRequest(query, otherApi.url);
    }, 20000);

    test("prints only the public key through the eval key subcommand", async () => {
        await setup();
        const command = getCommand(runtime, "eval").getSubcmd("key");
        const vm = runtime.client.tagVM;
        const msg = createCommandMessage("%eval key");

        const output = await renderCommandContent(runtime, command, "", { msg });

        expect(output).toContain(httpPublicKey.trim());
        expect(output).not.toContain("PRIVATE KEY");

        vm.unload();
        expect(vm.httpPublicKey).toBeNull();

        vm.load();
        expect(vm.httpPublicKey).toBe(httpPublicKey);
    }, 20000);

    test("signs empty wire bodies for false and zero request values", async () => {
        const { otherRequests } = await setup();
        const vm = runtime.client.tagVM;
        const msg = createCommandMessage("empty body");

        for (const data of [false, 0]) {
            const script = requestStatus({ url: `${otherApi.url}/receive`, method: "post", data });
            await expect(vm.runScript(script, { msg })).resolves.toBe("200");
        }

        expect(otherRequests).toHaveLength(2);

        for (const request of otherRequests) {
            expect(request.rawBody).toHaveLength(0);
            await verifyRequest(request, otherApi.url);
        }
    }, 20000);

    test("omits all reserved headers when signing is disabled", async () => {
        const { otherRequests } = await setup(false);
        const vm = runtime.client.tagVM;
        const headers = Object.fromEntries(VMRequestHeaders.values.map(name => [name, "script-supplied"]));
        headers.Authorization = "Bearer app-credential";

        const script = requestStatus({ url: `${otherApi.url}/receive`, headers });
        const values = { msg: createCommandMessage("emulated") };

        await expect(vm.runScript(script, values)).resolves.toBe("200");
        const [request] = otherRequests;

        expect(request.headers.authorization).toBe("Bearer app-credential");
        for (const name of VMRequestHeaders.values) {
            expect(request.headers[name.toLowerCase()]).toBeUndefined();
        }
    }, 20000);

    test("rejects malformed keys and keys that cannot sign Ed25519 requests", () => {
        const wrongKeys = generateKeyPairSync("ec", {
            namedCurve: "P-256",
            privateKeyEncoding: { type: "pkcs8", format: "pem" },
            publicKeyEncoding: { type: "spki", format: "pem" }
        });

        expect(() => new VMRequestAuth(botName)).toThrow("Missing VM HTTP private key");
        expect(() => new VMRequestAuth(botName, "malformed")).toThrow("Invalid VM HTTP private key");
        expect(() => new VMRequestAuth(botName, wrongKeys.privateKey)).toThrow("requires an Ed25519 private key");

        expect(() => new VMRequestAuth(botName, httpPrivateKey)).toThrow("Missing VM HTTP public key");
        expect(() => new VMRequestAuth(botName, httpPrivateKey, "malformed")).toThrow("Invalid VM HTTP public key");
        expect(() => new VMRequestAuth(botName, httpPrivateKey, wrongKeys.publicKey)).toThrow(
            "requires an Ed25519 public key"
        );

        const otherPublicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
        expect(() => new VMRequestAuth(botName, httpPrivateKey, otherPublicKey)).toThrow(
            "does not match the private key"
        );
    });

    test("replaces stale lowercase reserved headers when writing onto plain redirect objects", () => {
        const auth = new VMRequestAuth(botName, httpPrivateKey, httpPublicKey);
        const headers = {
            "x-levert-request-auth": "stale-token",
            "x-leveret-discord-user": "stale-user",
            "x-leveret-tag": "stale-tag",
            authorization: "Bearer keep"
        };

        auth.writeHeaders(headers, "GET", "https://example.com/next", "digest", { source: "eval", sub: "real-user" });

        expect(headers.authorization).toBe("Bearer keep");
        expect(headers["x-levert-request-auth"]).toBeUndefined();
        expect(headers["x-leveret-discord-user"]).toBeUndefined();
        expect(headers["x-leveret-tag"]).toBeUndefined();
        expect(headers[VMRequestHeaders.auth]).toBeTypeOf("string");
        expect(headers[VMRequestHeaders.discordUser]).toBe("real-user");
        expect(headers[VMRequestHeaders.tag]).toBeUndefined();
    });
});
