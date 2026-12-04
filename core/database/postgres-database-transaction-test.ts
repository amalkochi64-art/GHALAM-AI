import { PostgresDatabase } from "./postgres-database";

async function run(): Promise<void> {
    const statements: string[] = [];
    let connections = 0;
    let releases = 0;
    const fakeClient = {
        query: async (sql: string) => {
            statements.push(sql);
            return { rows: [], rowCount: 1 };
        },
        release: () => { releases += 1; }
    };
    const database = new PostgresDatabase({ connectionString: "postgresql://test:test@localhost/test" });
    (database as unknown as { pool: unknown }).pool = {
        connect: async () => { connections += 1; return fakeClient; },
        query: async () => { throw new Error("Pool query bypassed transaction client"); },
        end: async () => undefined
    };

    await database.transaction(async () => {
        await database.query("UPDATE products SET stock = stock - 1");
        await database.transaction(async () => {
            await database.query("INSERT INTO audit_events (id) VALUES ('event')");
        });
    });
    if (connections !== 1 || releases !== 1) throw new Error("Nested work did not share exactly one transaction connection");
    if (statements.join("|") !== "BEGIN|UPDATE products SET stock = stock - 1|INSERT INTO audit_events (id) VALUES ('event')|COMMIT") {
        throw new Error(`Expected business write and audit insert in one transaction; got ${statements.join("|")}`);
    }

    statements.length = 0;
    let rejected = false;
    try {
        await database.transaction(async () => {
            await database.query("UPDATE products SET stock = 0");
            throw new Error("business failure");
        });
    } catch {
        rejected = true;
    }
    if (!rejected || !statements.includes("ROLLBACK")) throw new Error("Failed transaction did not roll back");
    await database.close();
    console.log("POSTGRES NESTED TRANSACTION TEST: PASS");
}

void run().catch(error => { console.error(error); process.exitCode = 1; });
