import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { authOptions } from "./src/auth.js";

/**
 * Exists only for `pnpm auth:generate`. The CLI reads the schema off a
 * materialised instance, and the real one is a factory over request bindings,
 * so this builds the same options against a database it never queries.
 */
export const auth = betterAuth({
  ...authOptions,
  secret: "generate-only-never-used-at-runtime",
  database: drizzleAdapter(null as never, { provider: "sqlite" }),
});
