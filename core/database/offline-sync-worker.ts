import { PostgresDatabase } from "./postgres-database";
import { OfflineCommand, OfflineDurableStore } from "./offline-persistence";

export interface OfflineSyncResult {
    scanned: number;
    synced: number;
    conflicts: number;
    pending: number;
}

export interface OfflineSyncWorkerOptions {
    connectionString: string;
    maxConnections?: number;
    ssl?: boolean;
    pollIntervalMs?: number;
    batchSize?: number;
    store: OfflineDurableStore;
}

function safeErrorCode(error: unknown): string {
    if (error instanceof Error) {
        const code = (error as Error & { code?: unknown }).code;
        if (typeof code === "string" && /^[A-Z0-9_]{2,80}$/.test(code)) return code;
        const nestedErrors = (error as Error & { errors?: unknown[] }).errors;
        if (Array.isArray(nestedErrors)) {
            for (const nested of nestedErrors) {
                const nestedCode = nested && typeof nested === "object" ? (nested as { code?: unknown }).code : undefined;
                if (typeof nestedCode === "string" && /^[A-Z0-9_]{2,80}$/.test(nestedCode)) return nestedCode;
            }
        }
        const cause = (error as Error & { cause?: unknown }).cause;
        if (cause && cause !== error) {
            const causeCode = safeErrorCode(cause);
            if (causeCode !== "OFFLINE_SYNC_FAILED") return causeCode;
        }
        const message = error.message.toUpperCase().replace(/[^A-Z0-9_]+/g, "_").slice(0, 80);
        return message || "OFFLINE_SYNC_FAILED";
    }
    return "OFFLINE_SYNC_FAILED";
}

function isPostgresConnectivityError(code: string): boolean {
    return new Set([
        "POSTGRES_UNAVAILABLE", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH",
        "ENETUNREACH", "EPIPE", "57P01", "57P02", "57P03"
    ]).has(code);
}

export async function syncOfflineCommandsToPostgres(
    database: PostgresDatabase,
    store: OfflineDurableStore,
    batchSize = 50,
    migrationsAlreadyApplied = false
): Promise<OfflineSyncResult> {
    if (!(await database.isHealthy())) throw new Error("POSTGRES_UNAVAILABLE");
    if (!migrationsAlreadyApplied) await database.migrate();
    const commands = store.listPending(batchSize);
    let synced = 0;
    let conflicts = 0;

    for (const command of commands) {
        try {
            const remoteCommandId = await persistInboxCommand(database, command);
            store.markSynced(command.commandId, remoteCommandId);
            synced += 1;
        } catch (error) {
            const code = safeErrorCode(error);
            if (code === "OFFLINE_SYNC_IDEMPOTENCY_CONFLICT") {
                store.markConflict(command.commandId, code);
                conflicts += 1;
            } else {
                // Preserve the local command and retry on the next worker pass.
                store.markSyncAttemptError(command.commandId, code);
                if (isPostgresConnectivityError(code)) throw new Error("POSTGRES_UNAVAILABLE");
            }
        }
    }

    return {
        scanned: commands.length,
        synced,
        conflicts,
        pending: store.countPending()
    };
}

async function persistInboxCommand(database: PostgresDatabase, command: OfflineCommand): Promise<string> {
    return database.transaction(async client => {
        await database.ensureTenant(client, command.tenantId);
        await client.query(`
            INSERT INTO offline_sync_inbox (
                tenant_id, command_id, actor_id, actor_roles, http_method, route,
                idempotency_key, payload, payload_hash, status, captured_at
            ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9, 'pending_review', $10::timestamptz)
            ON CONFLICT DO NOTHING
        `, [
            command.tenantId,
            command.commandId,
            command.actorId,
            JSON.stringify(command.actorRoles),
            command.method,
            command.route,
            command.idempotencyKey,
            JSON.stringify(command.body),
            command.payloadHash,
            command.createdAt
        ]);

        const existing = await client.query<{
            command_id: string;
            payload_hash: string;
        }>(`
            SELECT command_id, payload_hash
            FROM offline_sync_inbox
            WHERE tenant_id = $1 AND (command_id = $2 OR idempotency_key = $3)
            ORDER BY CASE WHEN command_id = $2 THEN 0 ELSE 1 END
            LIMIT 1
        `, [command.tenantId, command.commandId, command.idempotencyKey]);

        const row = existing.rows[0];
        if (!row) throw new Error("OFFLINE_SYNC_INBOX_INSERT_NOT_CONFIRMED");
        if (row.payload_hash !== command.payloadHash) throw new Error("OFFLINE_SYNC_IDEMPOTENCY_CONFLICT");
        return row.command_id;
    });
}

export class OfflineSyncWorker {
    private readonly database: PostgresDatabase;
    private readonly pollIntervalMs: number;
    private readonly batchSize: number;
    private readonly store: OfflineDurableStore;
    private timer: NodeJS.Timeout | undefined;
    private running = false;
    private closed = false;
    private migrationsApplied = false;
    private activeRun: Promise<OfflineSyncResult | undefined> | undefined;

    constructor(options: OfflineSyncWorkerOptions) {
        this.database = new PostgresDatabase({
            connectionString: options.connectionString,
            maxConnections: options.maxConnections ?? 2,
            connectionTimeoutMillis: 2500,
            ssl: options.ssl
        });
        this.pollIntervalMs = Math.max(3000, Math.min(options.pollIntervalMs ?? 10000, 60000));
        this.batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 500));
        this.store = options.store;
    }

    start(): void {
        if (this.timer || this.closed) return;
        void this.runOnce();
        this.timer = setInterval(() => void this.runOnce(), this.pollIntervalMs);
        this.timer.unref();
    }

    runOnce(): Promise<OfflineSyncResult | undefined> {
        if (this.closed) return Promise.resolve(undefined);
        if (this.activeRun) return this.activeRun;
        this.activeRun = this.runTick().finally(() => {
            this.activeRun = undefined;
        });
        return this.activeRun;
    }

    private async runTick(): Promise<OfflineSyncResult | undefined> {
        if (this.running || this.closed) return undefined;
        this.running = true;
        try {
            const result = await syncOfflineCommandsToPostgres(this.database, this.store, this.batchSize, this.migrationsApplied);
            this.migrationsApplied = true;
            if (result.scanned > 0 || result.conflicts > 0) {
                console.log(`[GHALAM OFFLINE SYNC] scanned=${result.scanned} synced=${result.synced} conflicts=${result.conflicts} pending=${result.pending}`);
            }
            return result;
        } catch (error) {
            const code = safeErrorCode(error);
            if (isPostgresConnectivityError(code)) {
                if (process.env.GHALAM_STORAGE_MODE !== "offline-durable") {
                    process.env.GHALAM_STORAGE_MODE = "offline-durable";
                    process.env.GHALAM_LEARNING_PERSISTENCE = "memory";
                    console.warn("[GHALAM STORAGE] PostgreSQL connection lost. Durable offline command capture is active.");
                }
            } else {
                console.error("[GHALAM OFFLINE SYNC]", code);
            }
            return undefined;
        } finally {
            this.running = false;
        }
    }

    async close(): Promise<void> {
        if (this.closed) return;
        this.closed = true;
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        await this.activeRun?.catch(() => undefined);
        await this.database.close();
    }
}
