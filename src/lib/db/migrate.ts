import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { AppDatabase } from "./client";

/** Applies pending SQL migrations from ./drizzle inside the encrypted database. */
export function runMigrations(db: AppDatabase, migrationsFolder: string): void {
  migrate(db, { migrationsFolder });
}
