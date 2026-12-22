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

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const steps = [
    ["TypeScript build", ["run", "build"]],
    ["Full automated test suite", ["test"]]
];
if (requestPostgres) {
    for (const required of ["db:migrate", "test:database", "test:hr:database"]) {
        if (typeof manifest.scripts?.[required] !== "string") {
            stop(`Required PostgreSQL verification script is missing: ${required}`);
        }
    }
    steps.push(
        ["Standalone PostgreSQL migrations", ["run", "db:migrate"]],
        ["PostgreSQL integration tests", ["run", "test:database"]],
        ["PostgreSQL HR integration tests", ["run", "test:hr:database"]]
    );
}

for (const [label, args] of steps) {
    console.log(`\n========== ${label} ==========`);
    const result = spawnSync(npm, args, {
        cwd: projectRoot,
        env: process.env,
        stdio: "inherit",
        shell: process.platform === "win32",
        windowsHide: true
    });
    if (result.error) stop(`${label} could not start: ${result.error.message}`);
    if (result.signal) stop(`${label} was interrupted by signal ${result.signal}.`);
    if (result.status !== 0) stop(`${label} failed with exit code ${result.status ?? 1}.`);
    console.log(`[GHALAM VERIFY] ${label}: PASS`);
}

console.log("\n[GHALAM VERIFY] ALL REQUESTED CHECKS PASSED.");
