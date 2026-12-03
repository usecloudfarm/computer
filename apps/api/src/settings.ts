import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "./db/index.js";
import { providerKeys } from "./db/schema.js";
import { hintFor, seal } from "./secrets.js";
import { requireSession, type AuthedEnv } from "./session.js";
import type { ProviderId } from "./db/schema.js";

/**
 * The providers this app knows how to talk to. A closed list rather than a
 * free-text field: an unknown provider is a key nothing can ever use, stored
 * anyway.
 */
export const PROVIDERS = [
  { id: "openai", label: "OpenAI", keyPrefix: "sk-", docs: "https://platform.openai.com/api-keys" },
  {
    id: "anthropic",
    label: "Anthropic",
    keyPrefix: "sk-ant-",
    docs: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "moonshot",
    label: "Moonshot",
    keyPrefix: "sk-",
    docs: "https://platform.moonshot.ai/console/api-keys",
  },
] as const satisfies readonly { id: ProviderId; label: string; keyPrefix: string; docs: string }[];

const providerId = z.enum(["openai", "anthropic", "moonshot"]);
const newKey = z.object({ key: z.string().trim().min(8).max(400) });

export const settings = new Hono<AuthedEnv>();

settings.use("/*", requireSession);

/**
 * What the browser is allowed to know about a stored key: that it exists,
 * roughly which one it is, and when it was set. Never the key.
 */
settings.get("/providers", async (c) => {
  const db = getDatabase(c.env.DB);
  const rows = await db
    .select()
    .from(providerKeys)
    .where(eq(providerKeys.userId, c.get("user").id));

  const byProvider = new Map(rows.map((row) => [row.provider, row]));
  return c.json({
    providers: PROVIDERS.map((provider) => {
      const row = byProvider.get(provider.id);
      return {
        id: provider.id,
        label: provider.label,
        docs: provider.docs,
        configured: row !== undefined,
        hint: row?.hint ?? null,
        updatedAt: row?.updatedAt.getTime() ?? null,
      };
    }),
  });
});

settings.put("/providers/:provider", async (c) => {
  const provider = providerId.safeParse(c.req.param("provider"));
  if (!provider.success) return c.json({ error: "Unknown provider." }, 404);

  const parsed = newKey.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A key of 8–400 characters is required." }, 400);

  const key = parsed.data.key;
  const sealed = await seal(c.env.CREDENTIALS_SECRET, key);
  const now = new Date();
  const db = getDatabase(c.env.DB);

  // Upsert on the unique (user, provider) index: setting a key replaces the
  // one that was there, so there is never a question of which is live.
  const [row] = await db
    .insert(providerKeys)
    .values({
      id: crypto.randomUUID(),
      userId: c.get("user").id,
      provider: provider.data,
      ...sealed,
      hint: hintFor(key),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [providerKeys.userId, providerKeys.provider],
      set: { ...sealed, hint: hintFor(key), updatedAt: now },
    })
    .returning();

  return c.json({
    provider: { id: provider.data, configured: true, hint: row!.hint, updatedAt: now.getTime() },
  });
});

settings.delete("/providers/:provider", async (c) => {
  const provider = providerId.safeParse(c.req.param("provider"));
  if (!provider.success) return c.json({ error: "Unknown provider." }, 404);

  const db = getDatabase(c.env.DB);
  const removed = await db
    .delete(providerKeys)
    .where(and(eq(providerKeys.userId, c.get("user").id), eq(providerKeys.provider, provider.data)))
    .returning();
  if (removed.length === 0) return c.json({ error: "Not found" }, 404);

  return c.body(null, 204);
});

/**
 * Connected accounts: app integrations and MCP servers. Nothing is connectable
 * yet, so this answers with an empty list rather than inventing rows — the UI
 * shows the empty state and the shape is here for when there is something to
 * put in it.
 */
settings.get("/connections", (c) => c.json({ connections: [] }));
