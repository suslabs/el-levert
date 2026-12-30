import { describe, expect, test } from "vitest";

import CommandParseSession from "../../../../src/parsers/command/structs/CommandParseSession.js";
import CommandArgumentResult from "../../../../src/parsers/command/structs/CommandArgumentResult.js";
import CommandArgumentStates from "../../../../src/parsers/command/structs/CommandArgumentStates.js";
import CommandValidationIssue from "../../../../src/parsers/command/structs/CommandValidationIssue.js";

describe("CommandParseSession", () => {
    test("valid reflects syntax and result verdicts independently of issues", () => {
        const session = new CommandParseSession({});

        expect(session.valid).toBe(true);

        const issue = new CommandValidationIssue("notice", "Diagnostic");
        session.addResult(new CommandArgumentResult("arg1", "val", "val", true, [issue]));
        expect(session.valid).toBe(true);

        session.addResult(new CommandArgumentResult("arg2", "bad", null, false));
        expect(session.valid).toBe(false);

        const session2 = new CommandParseSession({});
        session2.failSyntax();
        expect(session2.valid).toBe(false);
        expect(session2.issues).toEqual([]);
    });

    test("resolves source values from args, results, and context", () => {
        const session = new CommandParseSession({
            argsText: "hello world",
            customProp: 42,
            prevArg: "context fallback"
        });

        expect(session.getSourceValue("args")).toBe("hello world");
        expect(session.getSourceValue("customProp")).toBe(42);

        session.addResult(new CommandArgumentResult("prevArg", "raw", "parsedValue", true));
        expect(session.getSourceValue("prevArg")).toBe("parsedValue");

        session.addResult(new CommandArgumentResult("prevArg", "", "", true));
        expect(session.getSourceValue("prevArg")).toBe("");
    });

    test("caches pattern regex matches per source and pattern", () => {
        const session = new CommandParseSession({
            argsText: "123-abc"
        });

        const pattern = /^(\d+)-([a-z]+)$/;

        let execCalls = 0;
        const origExec = pattern.exec.bind(pattern);
        pattern.exec = text => {
            execCalls++;
            return origExec(text);
        };

        const match1 = session.getPatternMatch(pattern, "args");
        const match2 = session.getPatternMatch(pattern, "args");

        expect(match1).toEqual(match2);
        expect(execCalls).toBe(1);
    });

    test("exposes the projected default source separately from the scanner input", () => {
        const session = new CommandParseSession({ argsText: "  --limit 3 hello " });
        session.openTextSource("args", "hello", new Map());

        expect(session.getSourceText("args")).toBe("  --limit 3 hello ");
        expect(session.getSourceValue("args")).toBe("hello");
        expect(session.getTextSource("args")).toEqual({ text: "hello", offset: 0 });
    });

    test("returns undefined option occurrences when a source was not scanned and serves option-stripped named values", () => {
        const session = new CommandParseSession({ argsText: "  plain  ", custom: "alpha --flag beta" });
        const reader = {};

        expect(session.getOptionOccurrences("args", reader)).toBeUndefined();
        expect(session.getSourceValue("args")).toBe("plain");
        expect(session.hasTextSource("args")).toBe(false);

        session.openTextSource("custom", "alpha beta", new Map());
        expect(session.getSourceValue("custom")).toBe("alpha beta");
        expect(session.getSourceText("custom")).toBe("alpha --flag beta");
    });

    test("tracks pending states, propagates pending read validity, and aborts pending entries", () => {
        const session = new CommandParseSession({});

        expect(session.hasPending).toBe(false);
        expect(session.isPending("user")).toBe(false);

        const settled = new CommandArgumentResult("sync", "ok", "ok", true);
        const pendingCoerce = CommandArgumentResult.pendingCoerce("user", "alice", true);
        const pendingRead = CommandArgumentResult.pendingRead("derived");

        expect(settled.resolved).toBe(true);
        expect(settled.pending).toBe(false);
        expect(settled.state).toBe(CommandArgumentStates.resolved);
        expect(pendingCoerce.pending).toBe(true);
        expect(pendingCoerce.state).toBe(CommandArgumentStates.pendingCoerce);
        expect(pendingRead.pending).toBe(true);
        expect(pendingRead.state).toBe(CommandArgumentStates.pendingRead);

        session.addResult(settled);
        session.addResult(pendingCoerce);
        session.addResult(pendingRead);

        expect(session.hasPending).toBe(true);
        expect(session.isPending("sync")).toBe(false);
        expect(session.isPending("user")).toBe(true);
        expect(session.isPending("derived")).toBe(true);
        expect(session.valid).toBe(true);

        const dupIssue = new CommandValidationIssue("duplicate_option", "Duplicate option: user");
        session.addResult(CommandArgumentResult.pendingCoerce("user", "bob", false, [dupIssue]));
        expect(session.valid).toBe(false);

        session.abortPending();
        expect(session.hasPending).toBe(false);
        expect(session.results.has("sync")).toBe(true);
        expect(session.results.has("user")).toBe(false);
        expect(session.results.has("derived")).toBe(false);
    });
});
