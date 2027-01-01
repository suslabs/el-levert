import { execFileSync } from "node:child_process";

const version = "0.2.7";

function getCommit() {
    try {
        const hash = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
            cwd: import.meta.dirname,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"]
        }).trim();

        return hash.length > 0 ? hash : null;
    } catch {
        return null;
    }
}

const commit = getCommit();

export { version, commit };
export default version;
