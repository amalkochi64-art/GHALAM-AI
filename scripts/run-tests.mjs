import { spawnSync } from "node:child_process";

const npmCli = process.env.npm_execpath;
const npmCommand = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
const npmArgs = npmCli ? [npmCli, "run", "test:unit:raw"] : ["run", "test:unit:raw"];
const testEnv = { ...process.env };

// Unit/integration tests must not accidentally bind to the developer's .env
// database. Live PostgreSQL checks run explicitly via npm run test:database.
delete testEnv.DATABASE_URL;
delete testEnv.GHALAM_LEARNING_PERSISTENCE;
delete testEnv.GHALAM_STORAGE_MODE;
delete testEnv.DATABASE_FALLBACK;

if (process.platform === "win32" && !npmCli) {
    console.error("GHALAM_TEST_RUNNER_FAILED npm_execpath is missing; run this script through npm on Windows.");
    process.exitCode = 1;
} else {
    echoMode();
    const result = spawnSync(npmCommand, npmArgs, {
        cwd: process.cwd(),
        env: testEnv,
        stdio: "inherit",
        shell: false,
        windowsHide: true
    });

    if (result.error) {
        console.error("GHALAM_TEST_RUNNER_FAILED", result.error.message);
        process.exitCode = 1;
    } else if (result.signal) {
        console.error("GHALAM_TEST_RUNNER_INTERRUPTED", result.signal);
        process.exitCode = 1;
    } else {
        process.exitCode = result.status ?? 1;
    }
}

function echoMode() {
    console.log("[GHALAM TEST] Running the full automated suite with isolated in-memory storage.");
    console.log("[GHALAM TEST] PostgreSQL integration tests are separate: npm run test:database");
}
