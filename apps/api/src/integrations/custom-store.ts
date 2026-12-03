import { and, eq } from "drizzle-orm";
import { getDatabase } from "../db/index.js";
import { mcpServers } from "../db/schema.js";
import { hintFor, seal, unseal } from "../secrets.js";
import { headersFor } from "./custom.js";
import { fetchIcon, iconKey } from "./icon.js";
import { consentUrl, discover, exchange, pkce, refresh, register } from "./custom-oauth.js";
import { signState } from "./oauth.js";
import type { Bindings } from "../env.js";

/**
 * Custom MCP servers: storage, and the OAuth dance around them.
 *
 * Sealed the same way as everything else that is a credential — AES-GCM at
 * rest, the last four characters kept so the UI can show which token is
 * there, and the value itself never leaving this module except to the agent
 * about to use it.
 */

export type AuthKind = "none" | "apiKey" | "headers" | "oauth";

/** One custom server, as the Apps page sees it. */
export type CustomServerState = {
  id: string;
  name: string;
  url: string;
  authKind: AuthKind;
  status: "connected" | "pending";
  hint: string | null;
  connectedAt: number;
};

function describe(row: typeof mcpServers.$inferSelect): CustomServerState {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    authKind: row.authKind,
    status: row.status,
    hint: row.hint,
    connectedAt: row.updatedAt.getTime(),
  };
}

export async function listCustomServers(
  env: Bindings,
  userId: string,
): Promise<CustomServerState[]> {
  const rows = await getDatabase(env.DB)
    .select()
    .from(mcpServers)
    .where(eq(mcpServers.userId, userId));
  return rows.map(describe);
}

/** Where the authorization server sends the browser back. */
function redirectFor(env: Bindings, id: string): string {
  return `${env.BETTER_AUTH_URL}/api/integrations/custom/${id}/callback`;
}

/**
 * Save a server, and say what has to happen next.
 *
 * Everything but OAuth is finished here: the credential is sealed and the
 * row is `connected`. OAuth cannot be — the person has to approve it at the
 * other end — so the row is written `pending` and an `authUrl` comes back
 * for the browser to follow.
 */
export async function saveCustomServer(
  env: Bindings,
  userId: string,
  input: {
    url: string;
    name: string;
    authKind: AuthKind;
    secret: string;
    challenge?: string | null;
  },
): Promise<{ server: CustomServerState; authUrl?: string } | { error: string }> {
  const database = getDatabase(env.DB);
  const now = new Date();

  const sealed = input.secret ? await seal(env.CREDENTIALS_SECRET, input.secret) : null;
  const id = crypto.randomUUID();

  const row = {
    id,
    userId,
    name: input.name.trim() || new URL(input.url).hostname,
    url: input.url,
    authKind: input.authKind,
    ciphertext: sealed?.ciphertext ?? null,
    iv: sealed?.iv ?? null,
    hint: input.authKind === "apiKey" && input.secret ? hintFor(input.secret) : null,
    status: input.authKind === "oauth" ? ("pending" as const) : ("connected" as const),
    createdAt: now,
    updatedAt: now,
  };

  const [saved] = await database
    .insert(mcpServers)
    .values(row)
    .onConflictDoUpdate({
      target: [mcpServers.userId, mcpServers.url],
      set: {
        name: row.name,
        authKind: row.authKind,
        ciphertext: row.ciphertext,
        iv: row.iv,
        hint: row.hint,
        status: row.status,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) return { error: "That server could not be saved." };

  await storeIcon(env, saved.id, saved.url);

  if (input.authKind !== "oauth") return { server: describe(saved) };

  const started = await beginOAuth(env, userId, saved.id, input.challenge ?? null);
  if ("error" in started) return started;
  return { server: describe(saved), authUrl: started.authUrl };
}

/**
 * Discover, register, and build the consent URL.
 *
 * All three happen now rather than at save time because they are the part
 * that can fail for reasons worth reporting — a server that advertises no
 * authorization server, or refuses to register a client, is one the person
 * needs to hear about before they are redirected anywhere.
 */
export async function beginOAuth(
  env: Bindings,
  userId: string,
  id: string,
  challenge: string | null,
): Promise<{ authUrl: string } | { error: string }> {
  const database = getDatabase(env.DB);
  const [row] = await database
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userId, userId), eq(mcpServers.id, id)));
  if (!row) return { error: "There is no such server." };

  const found = await discover(row.url, challenge);
  if ("error" in found) return found;

  let clientId = row.clientId;
  let clientSecret = row.clientSecret;

  if (!clientId) {
    if (!found.registerUrl) {
      return {
        error: "That server needs an OAuth client but does not offer registration.",
      };
    }
    const registered = await register(found.registerUrl, redirectFor(env, id));
    if ("error" in registered) return registered;
    clientId = registered.clientId;
    clientSecret = registered.clientSecret;
  }

  const { verifier, challenge: codeChallenge } = await pkce();

  await database
    .update(mcpServers)
    .set({
      clientId,
      clientSecret,
      tokenUrl: found.tokenUrl,
      verifier,
      status: "pending",
      updatedAt: new Date(),
    })
    .where(eq(mcpServers.id, id));

  /*
   * The same signed state the catalog's OAuth uses.
   *
   * The callback arrives as a redirect from another site, so it carries no
   * cookie worth trusting and has to say for itself whose connection it is.
   * The row id alone would not: it would let anyone holding one finish
   * somebody else's connection.
   */
  const state = await signState(env.CREDENTIALS_SECRET, {
    userId,
    integrationId: `custom:${id}`,
    nonce: crypto.randomUUID(),
  });

  return {
    authUrl: consentUrl({
      discovered: found,
      clientId,
      redirect: redirectFor(env, id),
      state,
      challenge: codeChallenge,
    }),
  };
}

export async function completeOAuth(
  env: Bindings,
  userId: string,
  id: string,
  code: string,
): Promise<{ ok: true } | { error: string }> {
  const database = getDatabase(env.DB);
  const [row] = await database
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userId, userId), eq(mcpServers.id, id)));

  if (!row?.clientId || !row.tokenUrl || !row.verifier) {
    return { error: "That connection was not started here, or has already finished." };
  }

  const tokens = await exchange({
    tokenUrl: row.tokenUrl,
    clientId: row.clientId,
    clientSecret: row.clientSecret,
    redirect: redirectFor(env, id),
    resource: row.url,
    code,
    verifier: row.verifier,
  });
  if ("error" in tokens) return tokens;

  const sealed = tokens.refreshToken
    ? await seal(env.CREDENTIALS_SECRET, tokens.refreshToken)
    : null;

  await database
    .update(mcpServers)
    .set({
      status: "connected",
      ciphertext: sealed?.ciphertext ?? null,
      iv: sealed?.iv ?? null,
      accessToken: tokens.accessToken,
      accessExpiresAt: tokens.expiresAt === null ? null : new Date(tokens.expiresAt),
      // Spent. Leaving it would be a live credential kept for nothing.
      verifier: null,
      updatedAt: new Date(),
    })
    .where(eq(mcpServers.id, id));

  return { ok: true };
}

/**
 * Keep the server's own favicon, so the Apps page never waits on its domain.
 *
 * Best-effort and never fatal: a server with no icon is a glyph, which the
 * UI already draws. Failing a connection over a missing picture would be
 * absurd.
 */
async function storeIcon(env: Bindings, id: string, url: string): Promise<void> {
  try {
    const icon = await fetchIcon(url);
    if (!icon) return;
    await env.DRIVE.put(iconKey(id), icon.bytes as unknown as ArrayBuffer, {
      httpMetadata: { contentType: icon.contentType },
    });
  } catch (error) {
    console.error("Could not store an icon for a custom server", error);
  }
}

export async function removeCustomServer(
  env: Bindings,
  userId: string,
  id: string,
): Promise<boolean> {
  const removed = await getDatabase(env.DB)
    .delete(mcpServers)
    .where(and(eq(mcpServers.userId, userId), eq(mcpServers.id, id)))
    .returning();

  // The icon is ours and belongs to the row; it goes with it.
  if (removed.length > 0) await env.DRIVE.delete(iconKey(id)).catch(() => {});

  return removed.length > 0;
}

/** A live access token for an OAuth server, refreshed when it has expired. */
async function tokenFor(
  env: Bindings,
  row: typeof mcpServers.$inferSelect,
): Promise<string | null> {
  const alive = row.accessExpiresAt === null || row.accessExpiresAt.getTime() > Date.now();
  if (row.accessToken && alive) return row.accessToken;
  if (!row.ciphertext || !row.iv || !row.clientId || !row.tokenUrl) return null;

  const refreshToken = await unseal(env.CREDENTIALS_SECRET, {
    ciphertext: row.ciphertext,
    iv: row.iv,
  });

  const tokens = await refresh({
    tokenUrl: row.tokenUrl,
    clientId: row.clientId,
    clientSecret: row.clientSecret,
    resource: row.url,
    refreshToken,
  });
  if ("error" in tokens) return null;

  const sealed = tokens.refreshToken
    ? await seal(env.CREDENTIALS_SECRET, tokens.refreshToken)
    : null;

  await getDatabase(env.DB)
    .update(mcpServers)
    .set({
      accessToken: tokens.accessToken,
      accessExpiresAt: tokens.expiresAt === null ? null : new Date(tokens.expiresAt),
      // Only when a new one came back: several providers issue a refresh
      // token once and never again, and overwriting with null ends the
      // connection at the next expiry.
      ...(sealed ? { ciphertext: sealed.ciphertext, iv: sealed.iv } : {}),
      updatedAt: new Date(),
    })
    .where(eq(mcpServers.id, row.id));

  return tokens.accessToken;
}

/** What an agent needs to call these servers: a URL and its headers. */
export type CustomConnection = {
  id: string;
  name: string;
  url: string;
  headers: Record<string, string>;
};

export async function customConnections(
  env: Bindings,
  userId: string,
): Promise<CustomConnection[]> {
  const rows = await getDatabase(env.DB)
    .select()
    .from(mcpServers)
    .where(eq(mcpServers.userId, userId));

  const out: CustomConnection[] = [];
  for (const row of rows) {
    if (row.status !== "connected") continue;

    let secret = "";
    if (row.authKind === "oauth") {
      const live = await tokenFor(env, row);
      // A grant that cannot be refreshed is a connection that cannot work;
      // leaving it out beats offering tools that all answer 401.
      if (!live) continue;
      secret = live;
    } else if (row.ciphertext && row.iv) {
      secret = await unseal(env.CREDENTIALS_SECRET, {
        ciphertext: row.ciphertext,
        iv: row.iv,
      });
    }

    out.push({
      id: row.id,
      name: row.name,
      url: row.url,
      headers: headersFor(row.authKind, secret),
    });
  }
  return out;
}
