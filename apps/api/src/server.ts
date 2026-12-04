import "dotenv/config";
import { closeSharedDatabase, getSharedDatabase } from "../../../core/database/shared-database";
import { getOfflineDurableStore, closeOfflineDurableStore } from "../../../core/database/offline-persistence";
import { OfflineSyncWorker } from "../../../core/database/offline-sync-worker";

const configuredPort = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535");
}

type StorageMode = "postgresql" | "offline-durable";

// Keep the connection settings in process memory so the background worker can
// reconnect after DATABASE_URL is hidden from app.ts for offline adapter binding.
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalDatabaseSsl = process.env.DATABASE_SSL === "true" ||
    (process.env.NODE_ENV === "production" && process.env.DATABASE_SSL !== "false");
const originalDatabasePoolMax = process.env.DATABASE_POOL_MAX ? Number(process.env.DATABASE_POOL_MAX) : 2;

function durableOfflineFallbackAllowed(): boolean {
    return process.env.NODE_ENV !== "production" ||
        process.env.DATABASE_FALLBACK === "durable" ||
        process.env.GHALAM_OFFLINE_MODE === "persistent";
}

function selectOfflineDurableMode(reason: "DATABASE_URL_MISSING" | "DATABASE_UNAVAILABLE"): StorageMode {
    if (!durableOfflineFallbackAllowed()) {
        throw new Error(reason === "DATABASE_URL_MISSING"
            ? "DATABASE_URL_REQUIRED_IN_PRODUCTION"
            : "DATABASE_UNAVAILABLE_IN_PRODUCTION");
    }

    // Do not silently use RAM. Open/validate the local durable queue before
    // accepting requests; startup fails closed if the disk store is unavailable.
    const offlineStore = getOfflineDurableStore();
    if (!offlineStore.healthCheck()) throw new Error("OFFLINE_STORAGE_UNHEALTHY");

    delete process.env.DATABASE_URL;
    process.env.GHALAM_STORAGE_MODE = "offline-durable";
    process.env.GHALAM_LEARNING_PERSISTENCE = "memory";
    console.warn(
        `[GHALAM STORAGE] ${reason}. Durable SQLite command queue is active. ` +
        "Business mutations are saved locally and synced to the PostgreSQL review inbox when connectivity returns. " +
        "They are not posted to business ledgers until reviewed."
    );
    return "offline-durable";
}

async function configureStorage(): Promise<StorageMode> {
    // Initialize the disk queue even while PostgreSQL is healthy so a later
    // mid-process outage can be handled without switching to volatile RAM.
    const offlineStore = getOfflineDurableStore();
    if (!offlineStore.healthCheck()) throw new Error("OFFLINE_STORAGE_UNHEALTHY");

    if (!originalDatabaseUrl) return selectOfflineDurableMode("DATABASE_URL_MISSING");

    let databaseAvailable = false;
    try {
        databaseAvailable = await getSharedDatabase().isHealthy();
    } catch {
        databaseAvailable = false;
    }

    if (!databaseAvailable) {
        await closeSharedDatabase().catch(() => undefined);
        return selectOfflineDurableMode("DATABASE_UNAVAILABLE");
    }

    // Reachable database with a schema/migration failure is a deployment error,
    // not an outage; don't hide it by switching to the offline queue.
    await getSharedDatabase().migrate();
    process.env.GHALAM_STORAGE_MODE = "postgresql";
    process.env.GHALAM_LEARNING_PERSISTENCE = "postgres";
    return "postgresql";
}

async function start(): Promise<void> {
    const storageMode = await configureStorage();

    // app.ts binds repository adapters at import time, after the selected mode.
    const { default: app } = await import("./app");
    const offlineStore = getOfflineDurableStore();
    const syncWorker = originalDatabaseUrl
        ? new OfflineSyncWorker({
            connectionString: originalDatabaseUrl,
            maxConnections: Number.isInteger(originalDatabasePoolMax) && originalDatabasePoolMax > 0 ? Math.min(originalDatabasePoolMax, 2) : 2,
            ssl: originalDatabaseSsl,
            store: offlineStore,
            pollIntervalMs: 10_000,
            batchSize: 50
        })
        : undefined;

    const server = app.listen(configuredPort, () => {
        console.log(`GHALAM-AI API running on port ${configuredPort} (storage: ${storageMode})`);
    });
    syncWorker?.start();

    let shuttingDown = false;
    const shutdown = () => {
        if (shuttingDown) return;
        shuttingDown = true;
        server.close(async error => {
            await syncWorker?.close().catch(() => undefined);
            await closeSharedDatabase().catch(() => undefined);
            closeOfflineDurableStore();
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
    closeOfflineDurableStore();
    process.exitCode = 1;
});
