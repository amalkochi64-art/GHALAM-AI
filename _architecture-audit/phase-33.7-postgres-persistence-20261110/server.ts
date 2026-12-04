import app from "./app";
import { closeSharedDatabase, getSharedDatabase } from "../../../core/database/shared-database";

const configuredPort = Number(process.env.PORT ?? 3000);

if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535");
}

async function start(): Promise<void> {
    if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL) {
        throw new Error("DATABASE_URL_REQUIRED_IN_PRODUCTION");
    }
    if (process.env.DATABASE_URL) {
        const database = getSharedDatabase();
        await database.migrate();
    } else {
        console.warn("DATABASE_URL is not configured; API is using in-memory repositories.");
    }

    const server = app.listen(configuredPort, () => {
        console.log("GHALAM-AI API running on port " + configuredPort);
    });

    const shutdown = () => {
        server.close(async error => {
            await closeSharedDatabase();
            if (error) {
                console.error("HTTP_SERVER_SHUTDOWN_FAILED");
                process.exitCode = 1;
            }
        });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

void start().catch(async error => {
    console.error("GHALAM_AI_STARTUP_FAILED", error instanceof Error ? error.message : "UNKNOWN_ERROR");
    await closeSharedDatabase().catch(() => undefined);
    process.exitCode = 1;
});
