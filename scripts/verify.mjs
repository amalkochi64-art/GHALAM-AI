import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const requestPostgres = process.argv.slice(2).includes("--postgres") || process.env.GHALAM_VERIFY_POSTGRES === "1";
const manifestPath = path.join(projectRoot, "package.json");

function stop(message, code = 1) {
    console.error(`\n[GHALAM VERIFY] ${message}`);
    process.exit(code);
}

if (!existsSync(manifestPath)) stop("package.json was not found at the project root.");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
for (const required of ["build", "test"]) {
    if (typeof manifest.scripts?.[required] !== "string") {
        stop(`Required npm script is missing: ${required}`);
    }
}
if (requestPostgres && !process.env.DATABASE_URL) {
    stop("--postgres requires DATABASE_URL. Configure a dedicated test database in .env; do not use production data.");
}

const npmCli = process.env.npm_execpath;
const npmCommand = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
if (process.platform === "win32" && !npmCli) {
    stop("npm_execpath is missing; invoke verification through npm on Windows.");
}
const steps = [
    ["TypeScript build", ["run", "build"]],
    ["Full automated test suite", ["test"]]
];
if (requestPostgres) {
    if (typeof manifest.scripts?.["test:database"] !== "string") {
        stop("The test:database npm script is missing.");
    }
    steps.push(["PostgreSQL integration test", ["run", "test:database"]]);
}

for (const [label, args] of steps) {
    console.log(`\n========== ${label} ==========`);
    const npmArgs = npmCli ? [npmCli, ...args] : args;
    const result = spawnSync(npmCommand, npmArgs, {
        cwd: projectRoot,
        env: process.env,
        stdio: "inherit",
        shell: false,
        windowsHide: true
    });
    if (result.error) stop(`${label} could not start: ${result.error.message}`);
    if (result.signal) stop(`${label} was interrupted by signal ${result.signal}.`);
    if (result.status !== 0) stop(`${label} failed with exit code ${result.status ?? 1}.`);
    console.log(`[GHALAM VERIFY] ${label}: PASS`);
}

console.log("\n[GHALAM VERIFY] ALL REQUESTED CHECKS PASSED.");
