import "dotenv/config";
import { PostgresDatabase } from "../../../core/database/postgres-database";

async function run(): Promise<void> {
    const database = PostgresDatabase.fromEnvironment();
    try {
        await database.migrate();
        console.log("DATABASE_MIGRATIONS_APPLIED");
    } finally {
        await database.close();
    }
}

void run().catch(error => {
    console.error("DATABASE_MIGRATION_FAILED", error instanceof Error ? error.message : "UNKNOWN_ERROR");
    process.exitCode = 1;
});
