import { defineConfig } from "drizzle-kit";

// Generate only. Migrations are applied by `wrangler d1 migrations apply`,
// which owns the binding and the local/remote distinction; drizzle-kit never
// needs D1 credentials here.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
