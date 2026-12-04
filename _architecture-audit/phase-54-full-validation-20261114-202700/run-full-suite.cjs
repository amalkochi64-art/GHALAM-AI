const path = require("node:path");
const { spawnSync } = require("node:child_process");

try {
    process.chdir(path.resolve(__dirname, "..", ".."));

    require("dotenv").config({
        path: path.resolve(process.cwd(), ".env")
    });

    if (!process.env.DATABASE_URL) {
        console.error("DATABASE_URL_MISSING");
        process.exit(2);
    }

    console.log("DATABASE_URL: LOADED (credentials hidden)");
    console.log("FULL TEST SUITE: START");

    const commandProcessor = process.env.ComSpec || "cmd.exe";

    const result = spawnSync(
        commandProcessor,
        ["/d", "/c", "npm test"],
        {
            cwd: process.cwd(),
            env: process.env,
            stdio: "inherit",
            windowsHide: true
        }
    );

    if (result.error) {
        console.error("TEST_RUNNER_ERROR:", result.error.message);
        process.exit(3);
    }

    if (result.signal) {
        console.error("TEST_RUNNER_SIGNAL:", result.signal);
        process.exit(4);
    }

    process.exit(
        typeof result.status === "number" ? result.status : 5
    );
} catch (error) {
    console.error("TEST_RUNNER_FAILURE:", error.message);
    process.exit(6);
}