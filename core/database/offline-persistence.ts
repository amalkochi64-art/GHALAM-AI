import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";

interface SqliteRunResult {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
}

interface SqliteStatement {
    run(...values: unknown[]): SqliteRunResult;
    get(...values: unknown[]): Record<string, unknown> | undefined;
    all(...values: unknown[]): Record<string, unknown>[];
}

interface SqliteDatabase {
    exec(sql: string): void;
    prepare(sql: string): SqliteStatement;
    close(): void;
}

interface SqliteModule {
    DatabaseSync: new (path: string) => SqliteDatabase;
}

// node:sqlite is built into the supported Node 22.16+/24 runtime; no native npm addon is required.
const sqlite = createRequire(__filename)("node:sqlite") as SqliteModule;

export type OfflineCommandStatus = "pending_sync" | "synced_pending_review" | "conflict";

export interface OfflineCommandInput {
    tenantId: string;
    actorId: string;
    actorRoles: string[];
    method: "POST" | "PUT" | "PATCH" | "DELETE";
    route: string;
    idempotencyKey: string;
    body: unknown;
}

export interface OfflineCommand {
    commandId: string;
    tenantId: string;
    actorId: string;
    actorRoles: string[];
    method: OfflineCommandInput["method"];
    route: string;
    idempotencyKey: string;
    body: unknown;
    payloadHash: string;
    status: OfflineCommandStatus;
    createdAt: string;
    syncedAt: string | null;
    remoteCommandId: string | null;
    lastError: string | null;
}

export interface OfflineCommandSummary {
    commandId: string;
    actorId: string;
    method: string;
    route: string;
    idempotencyKey: string;
    status: OfflineCommandStatus;
    createdAt: string;
    syncedAt: string | null;
    remoteCommandId: string | null;
    lastError: string | null;
}

export interface EnqueueResult {
    commandId: string;
    duplicate: boolean;
    status: OfflineCommandStatus;
    createdAt: string;
}

interface OfflineStoreOptions {
    maxDatabaseBytes?: number;
    maxPayloadBytes?: number;
}

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export function resolveOfflineDatabasePath(env: NodeJS.ProcessEnv = process.env): string {
    if (env.GHALAM_OFFLINE_DB_PATH?.trim()) return resolve(env.GHALAM_OFFLINE_DB_PATH.trim());
    if (process.platform === "win32") {
        const base = env.LOCALAPPDATA || env.APPDATA || join(homedir(), "AppData", "Local");
        return join(base, "GHALAM-AI", "offline", "ghalam-offline.sqlite");
    }
    if (process.platform === "darwin") {
        return join(homedir(), "Library", "Application Support", "GHALAM-AI", "offline", "ghalam-offline.sqlite");
    }
    const base = env.XDG_DATA_HOME || join(homedir(), ".local", "share");
    return join(base, "ghalam-ai", "offline", "ghalam-offline.sqlite");
}

export class OfflineDurableStore {
    private readonly database: SqliteDatabase;
    private readonly maxDatabaseBytes: number;
    private readonly maxPayloadBytes: number;
    private closed = false;

    constructor(databasePath = resolveOfflineDatabasePath(), options: OfflineStoreOptions = {}) {
        mkdirSync(dirname(databasePath), { recursive: true });
        const configuredMaxMb = Number(process.env.GHALAM_OFFLINE_DB_MAX_MB ?? 256);
        this.maxDatabaseBytes = options.maxDatabaseBytes ??
            (Number.isFinite(configuredMaxMb) && configuredMaxMb >= 16 && configuredMaxMb <= 4096
                ? Math.floor(configuredMaxMb * 1024 * 1024)
                : 256 * 1024 * 1024);
        this.maxPayloadBytes = options.maxPayloadBytes ?? 100 * 1024;
        this.database = new sqlite.DatabaseSync(databasePath);
        this.database.exec("PRAGMA journal_mode = WAL;");
        this.database.exec("PRAGMA synchronous = FULL;");
        this.database.exec("PRAGMA foreign_keys = ON;");
        this.database.exec("PRAGMA busy_timeout = 5000;");
        this.database.exec("PRAGMA wal_autocheckpoint = 1000;");
        const currentSchemaRow = this.database.prepare("PRAGMA user_version;").get();
        const currentSchemaVersion = Number(Object.values(currentSchemaRow ?? {})[0] ?? 0);
        if (currentSchemaVersion > 1) {
            this.database.close();
            this.closed = true;
            throw new Error("OFFLINE_DATABASE_SCHEMA_NEWER_THAN_APPLICATION");
        }
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS offline_commands (
                command_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                actor_id TEXT NOT NULL,
                actor_roles_json TEXT NOT NULL,
                http_method TEXT NOT NULL CHECK (http_method IN ('POST','PUT','PATCH','DELETE')),
                route TEXT NOT NULL,
                idempotency_key TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                payload_hash TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending_sync'
                    CHECK (status IN ('pending_sync','synced_pending_review','conflict')),
                created_at TEXT NOT NULL,
                synced_at TEXT,
                remote_command_id TEXT,
                last_error TEXT,
                UNIQUE (tenant_id, idempotency_key)
            );
            CREATE INDEX IF NOT EXISTS offline_commands_pending_idx
                ON offline_commands(status, created_at);
            CREATE INDEX IF NOT EXISTS offline_commands_tenant_actor_idx
                ON offline_commands(tenant_id, actor_id, created_at DESC);
        `);
        if (currentSchemaVersion === 0) this.database.exec("PRAGMA user_version = 1;");
        const integrity = this.database.prepare("PRAGMA quick_check;").get();
        const integrityResult = integrity ? String(Object.values(integrity)[0] ?? "") : "";
        if (integrityResult.toLowerCase() !== "ok") {
            this.database.close();
            this.closed = true;
            throw new Error("OFFLINE_DATABASE_INTEGRITY_FAILED");
        }
    }

    getPath(): string {
        this.assertOpen();
        const row = this.database.prepare("PRAGMA database_list;").all().find(item => String(item.name) === "main");
        return String(row?.file ?? "");
    }

    enqueue(input: OfflineCommandInput): EnqueueResult {
        this.assertOpen();
        const tenantId = this.requiredText(input.tenantId, "TENANT_ID_INVALID", 128);
        const actorId = this.requiredText(input.actorId, "ACTOR_ID_INVALID", 128);
        const route = this.requiredText(input.route, "OFFLINE_ROUTE_INVALID", 512);
        if (!route.startsWith("/api/") || route.includes("?")) throw new Error("OFFLINE_ROUTE_INVALID");
        const idempotencyKey = this.requiredText(input.idempotencyKey, "IDEMPOTENCY_KEY_REQUIRED", 128);
        if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new Error("IDEMPOTENCY_KEY_INVALID");
        const roles = [...new Set(input.actorRoles.filter(role => typeof role === "string"))].slice(0, 16);
        const bodyJson = canonicalJson(input.body ?? {});
        const payloadBytes = Buffer.byteLength(bodyJson, "utf8");
        if (payloadBytes > this.maxPayloadBytes) throw new Error("OFFLINE_PAYLOAD_TOO_LARGE");
        const payloadHash = createHash("sha256")
            .update(`${input.method}\n${route}\n${bodyJson}`, "utf8")
            .digest("hex");
        const createdAt = new Date().toISOString();
        const commandId = randomUUID();

        this.database.exec("BEGIN IMMEDIATE;");
        try {
            const existing = this.database.prepare(`
                SELECT command_id, payload_hash, status, created_at
                FROM offline_commands WHERE tenant_id = ? AND idempotency_key = ?
            `).get(tenantId, idempotencyKey);
            if (existing) {
                if (String(existing.payload_hash) !== payloadHash) throw new Error("IDEMPOTENCY_KEY_REUSED");
                this.database.exec("COMMIT;");
                return {
                    commandId: String(existing.command_id),
                    duplicate: true,
                    status: String(existing.status) as OfflineCommandStatus,
                    createdAt: String(existing.created_at)
                };
            }

            const bytes = this.database.prepare("PRAGMA page_count;").get();
            const pageSize = this.database.prepare("PRAGMA page_size;").get();
            const estimatedBytes = Number(Object.values(bytes ?? {})[0] ?? 0) * Number(Object.values(pageSize ?? {})[0] ?? 4096);
            const dbPath = this.getPath();
            let currentFileBytes = 0;
            if (dbPath) {
                try { currentFileBytes = statSync(dbPath).size; } catch { currentFileBytes = 0; }
                try { currentFileBytes += statSync(`${dbPath}-wal`).size; } catch { /* WAL may not exist yet. */ }
            }
            if (Math.max(estimatedBytes, currentFileBytes) + payloadBytes > this.maxDatabaseBytes) {
                throw new Error("OFFLINE_QUEUE_STORAGE_LIMIT_REACHED");
            }

            this.database.prepare(`
                INSERT INTO offline_commands (
                    command_id, tenant_id, actor_id, actor_roles_json, http_method, route,
                    idempotency_key, payload_json, payload_hash, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_sync', ?)
            `).run(commandId, tenantId, actorId, JSON.stringify(roles), input.method, route,
                idempotencyKey, bodyJson, payloadHash, createdAt);
            this.database.exec("COMMIT;");
            return { commandId, duplicate: false, status: "pending_sync", createdAt };
        } catch (error) {
            try { this.database.exec("ROLLBACK;"); } catch { /* Preserve original error. */ }
            throw error;
        }
    }

    listPending(limit = 50): OfflineCommand[] {
        this.assertOpen();
        const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(limit, 500)) : 50;
        const rows = this.database.prepare(`
            SELECT * FROM offline_commands
            WHERE status = 'pending_sync'
            ORDER BY created_at ASC, command_id ASC
            LIMIT ?
        `).all(safeLimit);
        return rows.map(row => this.mapCommand(row));
    }

    listForActor(tenantId: string, actorId: string, isAdmin: boolean, limit = 100): OfflineCommandSummary[] {
        this.assertOpen();
        const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(limit, 500)) : 100;
        const rows = isAdmin
            ? this.database.prepare(`SELECT * FROM offline_commands WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`).all(tenantId, safeLimit)
            : this.database.prepare(`SELECT * FROM offline_commands WHERE tenant_id = ? AND actor_id = ? ORDER BY created_at DESC LIMIT ?`).all(tenantId, actorId, safeLimit);
        return rows.map(row => ({
            commandId: String(row.command_id), actorId: String(row.actor_id), method: String(row.http_method),
            route: String(row.route), idempotencyKey: String(row.idempotency_key),
            status: String(row.status) as OfflineCommandStatus, createdAt: String(row.created_at),
            syncedAt: row.synced_at ? String(row.synced_at) : null,
            remoteCommandId: row.remote_command_id ? String(row.remote_command_id) : null,
            lastError: row.last_error ? String(row.last_error) : null
        }));
    }

    countPending(): number {
        this.assertOpen();
        const row = this.database.prepare("SELECT COUNT(*) AS count FROM offline_commands WHERE status = 'pending_sync'").get();
        return Number(row?.count ?? 0);
    }

    countSyncedPendingReview(): number {
        this.assertOpen();
        const row = this.database.prepare("SELECT COUNT(*) AS count FROM offline_commands WHERE status = 'synced_pending_review'").get();
        return Number(row?.count ?? 0);
    }

    markSynced(commandId: string, remoteCommandId: string): void {
        this.assertOpen();
        this.database.prepare(`
            UPDATE offline_commands SET status = 'synced_pending_review', synced_at = ?,
                remote_command_id = ?, last_error = NULL
            WHERE command_id = ? AND status = 'pending_sync'
        `).run(new Date().toISOString(), remoteCommandId, commandId);
    }

    markConflict(commandId: string, code: string): void {
        this.assertOpen();
        this.database.prepare(`
            UPDATE offline_commands SET status = 'conflict', last_error = ?
            WHERE command_id = ? AND status = 'pending_sync'
        `).run(code.slice(0, 160), commandId);
    }

    markSyncAttemptError(commandId: string, code: string): void {
        this.assertOpen();
        this.database.prepare(`
            UPDATE offline_commands SET last_error = ?
            WHERE command_id = ? AND status = 'pending_sync'
        `).run(code.slice(0, 160), commandId);
    }

    healthCheck(): boolean {
        this.assertOpen();
        const row = this.database.prepare("PRAGMA quick_check;").get();
        return String(Object.values(row ?? {})[0] ?? "").toLowerCase() === "ok";
    }

    close(): void {
        if (this.closed) return;
        try { this.database.exec("PRAGMA wal_checkpoint(TRUNCATE);"); } catch { /* SQLite will recover WAL on next open. */ }
        this.database.close();
        this.closed = true;
    }

    private mapCommand(row: Record<string, unknown>): OfflineCommand {
        return {
            commandId: String(row.command_id), tenantId: String(row.tenant_id), actorId: String(row.actor_id),
            actorRoles: JSON.parse(String(row.actor_roles_json)) as string[], method: String(row.http_method) as OfflineCommandInput["method"],
            route: String(row.route), idempotencyKey: String(row.idempotency_key), body: JSON.parse(String(row.payload_json)),
            payloadHash: String(row.payload_hash), status: String(row.status) as OfflineCommandStatus,
            createdAt: String(row.created_at), syncedAt: row.synced_at ? String(row.synced_at) : null,
            remoteCommandId: row.remote_command_id ? String(row.remote_command_id) : null,
            lastError: row.last_error ? String(row.last_error) : null
        };
    }

    private requiredText(value: unknown, code: string, maxLength: number): string {
        if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) throw new Error(code);
        return value.trim();
    }

    private assertOpen(): void {
        if (this.closed) throw new Error("OFFLINE_STORE_CLOSED");
    }
}

let sharedOfflineStore: OfflineDurableStore | undefined;

export function getOfflineDurableStore(): OfflineDurableStore {
    if (!sharedOfflineStore) sharedOfflineStore = new OfflineDurableStore();
    return sharedOfflineStore;
}

export function closeOfflineDurableStore(): void {
    if (!sharedOfflineStore) return;
    const store = sharedOfflineStore;
    sharedOfflineStore = undefined;
    store.close();
}
