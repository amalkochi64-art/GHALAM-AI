import { PostgresDatabase } from "./postgres-database";

let shared: PostgresDatabase | undefined;

export function getSharedDatabase(): PostgresDatabase {
    if (!shared) shared = PostgresDatabase.fromEnvironment();
    return shared;
}

export async function closeSharedDatabase(): Promise<void> {
    if (!shared) return;
    const database = shared;
    shared = undefined;
    await database.close();
}
