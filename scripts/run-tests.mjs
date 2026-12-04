import { spawnSync } from "node:child_process";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const testEnv = { ...process.env };

// Unit/integration tests must not accidentally bind to the developer's .env
// database. Live PostgreSQL checks run explicitly via npm run test:database.
delete testEnv.DATABASE_URL;
delete testEnv.GHALAM_LEARNING_PERSISTENCE;
delete testEnv.GHALAM_STORAGE_MODE;
delete testEnv.DATABASE_FALLBACK;

echoMode();
const result = spawnSync(npm, ["run", "test:unit:raw"], {
    cwd: process.cwd(),
    env: testEnv,
    stdio: "inherit",
    shell: process.platform === "win32",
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

function echoMode() {
    console.log("[GHALAM TEST] Running the full automated suite with isolated in-memory storage.");
    console.log("[GHALAM TEST] PostgreSQL integration tests are separate: npm run test:database");
}
