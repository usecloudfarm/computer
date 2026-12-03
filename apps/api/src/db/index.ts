import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.js";

export type Database = ReturnType<typeof getDatabase>;

let cached: ReturnType<typeof create> | undefined;

function create(binding: D1Database) {
  return drizzle(binding, { schema });
}

/**
 * One client per isolate. A D1 binding is a stub rather than a pool — it holds
 * no connection open — so caching the client across requests keeps no I/O
 * alive, and every request an isolate serves is handed the same bindings.
 */
export function getDatabase(binding: D1Database) {
  cached ??= create(binding);
  return cached;
}
