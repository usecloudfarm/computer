import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { getDatabase } from "./db/index.js";
import * as schema from "./db/schema.js";
import type { Bindings } from "./env.js";

/**
 * Everything that does not depend on the request bindings. Split out so
 * `auth.config.ts` can hand the CLI the same configuration the Worker runs,
 * and the generated schema cannot drift from it.
 */
export const authOptions = {
  emailAndPassword: { enabled: true },
  advanced: {
    // A Worker gets the client address here, not in X-Forwarded-For, which is
    // what Better Auth reads by default. Without it every request shares one
    // rate-limit bucket per path.
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
  },
} satisfies BetterAuthOptions;

let cached: ReturnType<typeof build> | undefined;

function build(env: Bindings) {
  return betterAuth({
    ...authOptions,
    database: drizzleAdapter(getDatabase(env.DB), { provider: "sqlite", schema }),
    secret: env.BETTER_AUTH_SECRET,
    // The public origin, which is the Next app — the browser never addresses
    // the Worker directly, it goes through the /api rewrite. basePath stays at
    // its default /api/auth, which is where the Worker mounts the handler.
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.BETTER_AUTH_URL],
  });
}

/**
 * One instance per isolate. Building it parses the configuration and derives
 * key material, which is wasted work on every request, and the bindings it
 * closes over are the same for every request an isolate serves.
 */
export function getAuth(env: Bindings) {
  cached ??= build(env);
  return cached;
}

export type Auth = ReturnType<typeof build>;
