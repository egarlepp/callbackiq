import { defineConfig } from "drizzle-kit";

// Used only to generate SQL migrations from the schema (`npm run db:generate`).
// Migrations are applied at unlock time by src/lib/db/migrate.ts, using the
// encryption key, so drizzle-kit never needs to open the real database.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
});
