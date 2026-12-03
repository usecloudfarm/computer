import { and, eq } from "drizzle-orm";
import { getDatabase } from "../db/index.js";
import { integrations, oauthClients } from "../db/schema.js";
import { seal, unseal } from "../secrets.js";
import { integrationById, type Integration } from "./catalog.js";
import type { Bindings } from "../env.js";

/**
 * OAuth, the ordinary way.
 *
 * Google's MCP servers are not OAuth-discoverable: they answer `initialize`
 * and `tools/list` to anybody, send no `WWW-Authenticate` challenge, and
 * simply refuse `tools/call` without a bearer token. So there is no dance to
 * discover — it is a plain authorization-code flow against Google, and what
 * the MCP server wants is the access token that falls out of it.
 *
 * Google has no dynamic client registration either, so the person brings
 * their own client id and secret. That is the one unavoidable manual step,
 * and the UI says so rather than failing at the end of a redirect.
 */

/** Signed, so a callback cannot be made to act for somebody else. */
type State = { userId: string; integrationId: string; nonce: string };

export async function signState(secret: string, state: State): Promise<string> {
  const body = btoa(JSON.stringify(state)).replaceAll("=", "");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const tag = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `${body}.${tag}`;
}

export async function readState(secret: string, token: string): Promise<State | null> {
  const [body, tag] = token.split(".");
  if (!body || !tag) return null;
  const expected = await signState(secret, JSON.parse(atob(body)) as State);
  // Compare the whole token: the body is in both, so this also catches a
  // tampered body that happens to re-sign.
  if (expected !== token) return null;
  try {
    return JSON.parse(atob(body)) as State;
  } catch {
    return null;
  }
}

/** The client this person registered with the provider, if any. */
export async function clientFor(
  env: Bindings,
  userId: string,
  provider: "google",
): Promise<{ clientId: string; clientSecret: string } | null> {
  const [row] = await getDatabase(env.DB)
    .select()
    .from(oauthClients)
    .where(and(eq(oauthClients.userId, userId), eq(oauthClients.provider, provider)))
    .limit(1);
  if (!row) return null;

  return {
    clientId: row.clientId,
    clientSecret: await unseal(env.CREDENTIALS_SECRET, {
      ciphertext: row.ciphertext,
      iv: row.iv,
    }),
  };
}

export async function saveClient(
  env: Bindings,
  userId: string,
  provider: "google",
  clientId: string,
  clientSecret: string,
): Promise<void> {
  const sealed = await seal(env.CREDENTIALS_SECRET, clientSecret);
  const now = new Date();
  await getDatabase(env.DB)
    .insert(oauthClients)
    .values({
      id: crypto.randomUUID(),
      userId,
      provider,
      clientId,
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [oauthClients.userId, oauthClients.provider],
      set: { clientId, ciphertext: sealed.ciphertext, iv: sealed.iv, updatedAt: now },
    });
}

/** Where the provider sends the browser back. Must match what they registered. */
export function redirectUri(env: Bindings, integrationId: string): string {
  return `${env.BETTER_AUTH_URL}/api/integrations/${integrationId}/callback`;
}

/**
 * The consent URL.
 *
 * `access_type=offline` with `prompt=consent` is what makes Google issue a
 * refresh token. Without both, a second authorization returns only an access
 * token and the connection silently stops working an hour later.
 */
export async function authorizeUrl(
  env: Bindings,
  userId: string,
  entry: Integration,
  client: { clientId: string },
): Promise<string> {
  if (entry.auth.kind !== "oauth") throw new Error("Not an OAuth integration.");

  const url = new URL(entry.auth.authorizeUrl);
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", redirectUri(env, entry.id));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", entry.auth.scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set(
    "state",
    await signState(env.CREDENTIALS_SECRET, {
      userId,
      integrationId: entry.id,
      nonce: crypto.randomUUID(),
    }),
  );
  return url.toString();
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

async function exchange(
  tokenUrl: string,
  body: Record<string, string>,
): Promise<TokenResponse | { error: string }> {
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const payload = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || payload.error) {
    return {
      error: payload.error_description ?? payload.error ?? `Token endpoint ${response.status}`,
    };
  }
  return payload;
}

/** Swap the code for tokens and store them. */
export async function completeAuthorization(
  env: Bindings,
  userId: string,
  entry: Integration,
  code: string,
): Promise<{ ok: true } | { error: string }> {
  if (entry.auth.kind !== "oauth") return { error: "Not an OAuth integration." };

  const client = await clientFor(env, userId, entry.auth.provider);
  if (!client) return { error: "No OAuth client is configured." };

  const tokens = await exchange(entry.auth.tokenUrl, {
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri(env, entry.id),
    grant_type: "authorization_code",
  });
  if ("error" in tokens) return { error: tokens.error };
  if (!tokens.refresh_token) {
    return { error: "Google returned no refresh token. Remove the app's access and try again." };
  }

  const sealed = await seal(env.CREDENTIALS_SECRET, tokens.refresh_token);
  const now = new Date();
  await getDatabase(env.DB)
    .insert(integrations)
    .values({
      id: crypto.randomUUID(),
      userId,
      integrationId: entry.id,
      status: "connected",
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      hint: null,
      accessToken: tokens.access_token ?? null,
      accessExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [integrations.userId, integrations.integrationId],
      set: {
        status: "connected",
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        accessToken: tokens.access_token ?? null,
        accessExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null,
        updatedAt: now,
      },
    });

  return { ok: true };
}

/** A minute of slack, so a token does not expire mid-request. */
const EARLY = 60_000;

/**
 * A usable access token, refreshing when the stored one is spent.
 *
 * The refreshed token is written back, so a conversation that makes twenty
 * tool calls refreshes once rather than twenty times.
 */
export async function accessTokenFor(
  env: Bindings,
  userId: string,
  integrationId: string,
): Promise<string | null> {
  const entry = integrationById(integrationId);
  if (!entry || entry.auth.kind !== "oauth") return null;

  const db = getDatabase(env.DB);
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.userId, userId), eq(integrations.integrationId, integrationId)))
    .limit(1);
  if (!row?.ciphertext || !row.iv) return null;

  const live =
    row.accessToken && row.accessExpiresAt && row.accessExpiresAt.getTime() - EARLY > Date.now();
  if (live) return row.accessToken;

  const client = await clientFor(env, userId, entry.auth.provider);
  if (!client) return null;

  const refreshToken = await unseal(env.CREDENTIALS_SECRET, {
    ciphertext: row.ciphertext,
    iv: row.iv,
  });
  const tokens = await exchange(entry.auth.tokenUrl, {
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    grant_type: "refresh_token",
  });
  if ("error" in tokens || !tokens.access_token) {
    console.error(`Could not refresh ${integrationId}`, "error" in tokens ? tokens.error : "");
    return null;
  }

  await db
    .update(integrations)
    .set({
      accessToken: tokens.access_token,
      accessExpiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null,
      updatedAt: new Date(),
    })
    .where(eq(integrations.id, row.id));

  return tokens.access_token;
}
