import { and, eq } from "drizzle-orm";
import { getDatabase } from "../db/index.js";
import { integrations } from "../db/schema.js";
import { hintFor, seal, unseal } from "../secrets.js";
import { CATALOG, CATEGORIES, integrationById, type Integration } from "./catalog.js";
import { accessTokenFor } from "./oauth.js";
import { customConnections } from "./custom-store.js";
import type { Bindings } from "../env.js";

/**
 * Which integrations an account has connected, and the keys behind them.
 *
 * The same sealing as provider keys: AES-GCM at rest, the last four
 * characters kept in the clear so the UI can show which key is there, and
 * the key itself never leaving this module except to the agent that is about
 * to use it.
 */

/** The catalog entry plus this account's state for it. */
export type IntegrationState = {
  id: string;
  name: string;
  tagline: string;
  category: string;
  authKind: "open" | "apiKey" | "oauth";
  docs: string;
  /** Only on `apiKey` integrations. */
  keyLabel?: string;
  keyPlaceholder?: string;
  keyOptional?: boolean;
  /** Only on `oauth` integrations. */
  prerequisite?: string;
  connected: boolean;
  /**
   * Whether the connection actually finished.
   *
   * `pending` is an OAuth round trip that was started and never came back —
   * consent refused, or the tab closed on the provider's page. Until now
   * that was indistinguishable from a working connection in the UI, which
   * is the worst way to find out: the app looks connected and every tool
   * call answers 401.
   */
  status: "connected" | "pending" | null;
  hint: string | null;
  connectedAt: number | null;
};

function describe(
  entry: Integration,
  row?: { hint: string | null; updatedAt: Date; status?: "connected" | "pending" },
) {
  return {
    id: entry.id,
    name: entry.name,
    tagline: entry.tagline,
    category: entry.category,
    authKind: entry.auth.kind,
    docs: entry.auth.docs,
    ...(entry.auth.kind === "apiKey"
      ? {
          keyLabel: entry.auth.label,
          keyPlaceholder: entry.auth.placeholder,
          keyOptional: entry.auth.optional === true,
        }
      : entry.auth.kind === "oauth" && entry.auth.prerequisite
        ? { prerequisite: entry.auth.prerequisite }
        : {}),
    connected: row !== undefined,
    status: row ? (row.status ?? "connected") : null,
    hint: row?.hint ?? null,
    connectedAt: row?.updatedAt.getTime() ?? null,
  } satisfies IntegrationState;
}

/** The whole catalog, each entry carrying this account's state for it. */
export async function listIntegrations(env: Bindings, userId: string): Promise<IntegrationState[]> {
  const rows = await getDatabase(env.DB)
    .select()
    .from(integrations)
    .where(eq(integrations.userId, userId));
  const byId = new Map(rows.map((row) => [row.integrationId, row]));

  return CATALOG.map((entry) => {
    const row = byId.get(entry.id);
    return describe(
      entry,
      row ? { hint: row.hint, updatedAt: row.updatedAt, status: row.status } : undefined,
    );
  });
}

export async function connectWithKey(
  env: Bindings,
  userId: string,
  integrationId: string,
  key: string,
): Promise<IntegrationState | { error: string }> {
  const entry = integrationById(integrationId);
  if (!entry) return { error: "There is no such integration." };
  if (entry.auth.kind === "oauth") return { error: `${entry.name} connects with OAuth.` };

  const trimmed = key.trim();
  if (entry.auth.kind === "apiKey" && !trimmed && !entry.auth.optional) {
    return { error: `A ${entry.auth.label} is required.` };
  }

  const now = new Date();
  const sealed = trimmed ? await seal(env.CREDENTIALS_SECRET, trimmed) : null;

  await getDatabase(env.DB)
    .insert(integrations)
    .values({
      id: crypto.randomUUID(),
      userId,
      integrationId,
      status: "connected",
      ciphertext: sealed?.ciphertext ?? null,
      iv: sealed?.iv ?? null,
      hint: trimmed ? hintFor(trimmed) : null,
      accessToken: null,
      accessExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [integrations.userId, integrations.integrationId],
      set: {
        status: "connected",
        ciphertext: sealed?.ciphertext ?? null,
        iv: sealed?.iv ?? null,
        hint: trimmed ? hintFor(trimmed) : null,
        updatedAt: now,
      },
    });

  return describe(entry, { hint: trimmed ? hintFor(trimmed) : null, updatedAt: now });
}

/** Record that an OAuth connection exists. The tokens are the client's. */
export async function markConnected(
  env: Bindings,
  userId: string,
  integrationId: string,
  status: "connected" | "pending",
): Promise<void> {
  const now = new Date();
  await getDatabase(env.DB)
    .insert(integrations)
    .values({
      id: crypto.randomUUID(),
      userId,
      integrationId,
      status,
      ciphertext: null,
      iv: null,
      hint: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [integrations.userId, integrations.integrationId],
      set: { status, updatedAt: now },
    });
}

export async function disconnect(
  env: Bindings,
  userId: string,
  integrationId: string,
): Promise<boolean> {
  const removed = await getDatabase(env.DB)
    .delete(integrations)
    .where(and(eq(integrations.userId, userId), eq(integrations.integrationId, integrationId)))
    .returning();
  return removed.length > 0;
}

/** What an agent needs to reach one person's connected servers. */
export type ConnectedServer = {
  id: string;
  name: string;
  /** `mcp` for a remote server, or the native provider that serves it. */
  kind: "mcp" | "gmail" | "gcal";
  url: string;
  describes: string;
  /**
   * The bearer token for this server, already resolved: a pasted API key for
   * one kind, a freshly minted OAuth access token for the other. Empty when
   * the server takes no credentials at all.
   *
   * Resolving it here is what lets everything above this line treat all
   * three integrations the same way — they are all bearer-token MCP over
   * Streamable HTTP, and the only thing that differed was where the token
   * came from.
   */
  token: string;
  /**
   * The full header set, when a bearer is not the whole story.
   *
   * A server somebody added themselves may want several headers with names
   * of their choosing, which no single token can express. Catalog entries
   * leave this unset and are addressed by `token` as before.
   */
  headers?: Record<string, string>;
};

/**
 * Every server this account has connected, ready to call.
 *
 * Done in the Worker rather than the agent: D1 and the sealing secret are
 * the Worker's, and a token travels to the object for the length of one
 * call — the same arrangement as the model provider keys.
 */
export async function connectedServers(env: Bindings, userId: string): Promise<ConnectedServer[]> {
  const rows = await getDatabase(env.DB)
    .select()
    .from(integrations)
    .where(eq(integrations.userId, userId));

  const servers: ConnectedServer[] = [];
  for (const row of rows) {
    const entry = integrationById(row.integrationId);
    // A row for an integration the catalog has since dropped.
    if (!entry || row.status !== "connected") continue;

    let token = "";
    if (entry.auth.kind === "oauth") {
      const live = await accessTokenFor(env, userId, entry.id);
      // An expired grant is a connection that cannot work; leaving it out
      // is better than offering tools that will all answer 401.
      if (!live) continue;
      token = live;
    } else if (row.ciphertext && row.iv) {
      token = await unseal(env.CREDENTIALS_SECRET, {
        ciphertext: row.ciphertext,
        iv: row.iv,
      });
    }

    servers.push({
      id: entry.id,
      name: entry.name,
      kind: entry.server.kind ?? "mcp",
      url: entry.server.url,
      describes: entry.describes,
      token,
    });
  }

  /*
   * Servers somebody added by URL, alongside the catalog's.
   *
   * Appended here rather than handled anywhere upstream, because to an
   * agent they are the same thing: an address and the headers to reach it
   * with. Nothing above this line needs to know which list a server came
   * from.
   */
  for (const custom of await customConnections(env, userId)) {
    servers.push({
      id: custom.id,
      name: custom.name,
      kind: "mcp",
      url: custom.url,
      describes: `Tools from ${custom.name}.`,
      token: "",
      headers: custom.headers,
    });
  }

  return servers;
}

/** A shelf of the catalog, with how much is on it today. */
export type CategoryState = {
  id: string;
  label: string;
  blurb: string;
  icon: string;
  count: number;
};

/**
 * Every category, including the empty ones.
 *
 * The empty ones are the point: they are what the catalog is going to be,
 * and a sidebar that hid them would make three integrations look like the
 * finished product.
 */
export function listCategories(): CategoryState[] {
  return CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    blurb: category.blurb,
    icon: category.icon,
    count: CATALOG.filter((entry) => entry.category === category.id).length,
  }));
}
