import { Hono } from "hono";
import { z } from "zod";
import { integrationById } from "./integrations/catalog.js";
import {
  authorizeUrl,
  clientFor,
  completeAuthorization,
  readState,
  redirectUri,
  saveClient,
} from "./integrations/oauth.js";
import {
  connectWithKey,
  disconnect,
  listCategories,
  listIntegrations,
} from "./integrations/store.js";
import { probe } from "./integrations/custom.js";
import {
  beginOAuth,
  listCustomServers,
  removeCustomServer,
  saveCustomServer,
  completeOAuth,
} from "./integrations/custom-store.js";
import { fetchIcon, iconKey } from "./integrations/icon.js";
import { getDatabase } from "./db/index.js";
import { mcpServers } from "./db/schema.js";
import { and, eq } from "drizzle-orm";
import { requireSession, type AuthedEnv } from "./session.js";

/**
 * The integrations API.
 *
 * Four verbs: see what there is, connect one, come back from a provider's
 * consent screen, disconnect one. The catalog is code, so there is nothing
 * to create or edit — the only thing that varies is how a connection is
 * made, which is the catalog entry's business and not this file's.
 */
export const integrationRoutes = new Hono<AuthedEnv>();

const keyBody = z.object({ key: z.string().max(400).optional() });

const probeBody = z.object({ url: z.string().trim().min(8).max(2048) });

/**
 * What the Connect App dialog sends.
 *
 * `headers` is a record rather than a string so the shape is validated here
 * rather than after it has been sealed — a malformed header map is a
 * mistake worth catching while somebody is still looking at the form.
 */
const customBody = z.object({
  url: z.string().trim().min(8).max(2048),
  name: z.string().trim().max(120).optional(),
  authKind: z.enum(["none", "apiKey", "headers", "oauth"]),
  token: z.string().trim().max(4096).optional(),
  headers: z.record(z.string().max(120), z.string().max(4096)).optional(),
});
const clientBody = z.object({
  clientId: z.string().trim().min(10).max(400),
  clientSecret: z.string().trim().min(5).max(400),
});

/**
 * The callback is reached by a redirect from the provider, which carries no
 * cookie we can rely on across sites — so it authenticates on its own,
 * through the signed `state` it issued. Registered before the session guard
 * for that reason.
 */
integrationRoutes.get("/:id/callback", async (c) => {
  const entry = integrationById(c.req.param("id"));
  const back = new URL("/apps", c.env.BETTER_AUTH_URL);

  const failed = (why: string) => {
    back.searchParams.set("failed", entry?.id ?? "unknown");
    back.searchParams.set("why", why);
    return c.redirect(back.toString());
  };

  if (!entry) return failed("No such integration.");

  const error = c.req.query("error");
  if (error) return failed(error);

  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state) return failed("The provider sent no authorization code.");

  const claim = await readState(c.env.CREDENTIALS_SECRET, state);
  if (!claim || claim.integrationId !== entry.id) return failed("That authorization is not valid.");

  const done = await completeAuthorization(c.env, claim.userId, entry, code);
  if ("error" in done) return failed(done.error);

  back.searchParams.set("connected", entry.id);
  return c.redirect(back.toString());
});

/**
 * The same arrangement as the callback above, for a server somebody added
 * themselves: reached by a redirect from another site, so it authenticates
 * on the signed `state` it issued rather than on a cookie.
 */
integrationRoutes.get("/custom/:id/callback", async (c) => {
  const id = c.req.param("id");
  const back = new URL("/apps", c.env.BETTER_AUTH_URL);

  const failed = (why: string) => {
    back.searchParams.set("failed", "server");
    back.searchParams.set("why", why);
    return c.redirect(back.toString());
  };

  const error = c.req.query("error");
  if (error) return failed(c.req.query("error_description") ?? error);

  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state) return failed("That server sent no authorization code.");

  const claim = await readState(c.env.CREDENTIALS_SECRET, state);
  if (!claim || claim.integrationId !== `custom:${id}`) {
    return failed("That authorization is not valid.");
  }

  const done = await completeOAuth(c.env, claim.userId, id, code);
  if ("error" in done) return failed(done.error);

  back.searchParams.set("connected", "server");
  return c.redirect(back.toString());
});

integrationRoutes.use("/*", requireSession);

/**
 * Ask a server whether it wants credentials, before asking the person.
 *
 * A read-only call to somebody else's server, which is why it is a POST
 * that stores nothing: the URL is in a body rather than a query string so
 * it stays out of logs, and nothing is written until they press save.
 */
integrationRoutes.post("/custom/probe", async (c) => {
  const parsed = probeBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `url` is required." }, 400);

  return c.json(await probe(parsed.data.url));
});

integrationRoutes.post("/custom", async (c) => {
  const parsed = customBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "That server could not be read." }, 400);

  const { url, name, authKind, token, headers } = parsed.data;

  // The one thing worth re-checking server-side: the dialog could have been
  // bypassed, and this is the call that fetches a URL somebody chose.
  const checked = await probe(url);
  if (!checked.reachable) return c.json({ error: checked.error }, 400);

  if (authKind === "apiKey" && !token) {
    return c.json({ error: "A token is required for bearer authentication." }, 400);
  }
  if (authKind === "headers" && Object.keys(headers ?? {}).length === 0) {
    return c.json({ error: "Add at least one header." }, 400);
  }

  const secret =
    authKind === "apiKey" ? (token ?? "") : authKind === "headers" ? JSON.stringify(headers) : "";

  const saved = await saveCustomServer(c.env, c.get("user").id, {
    url,
    name: name ?? (checked.reachable ? (checked.name ?? "") : ""),
    authKind,
    secret,
  });
  if ("error" in saved) return c.json(saved, 400);

  return c.json(saved, 201);
});

/**
 * Start, or restart, a custom server's OAuth.
 *
 * The same call serves both: a connection that was never finished and one
 * whose grant has been revoked need the identical thing — a fresh trip to
 * the consent screen — and `beginOAuth` reuses the client it registered the
 * first time rather than making another.
 */
integrationRoutes.post("/custom/:id/authorize", async (c) => {
  const started = await beginOAuth(c.env, c.get("user").id, c.req.param("id"), null);
  if ("error" in started) return c.json(started, 400);
  return c.json(started);
});

/**
 * A custom server's icon, from our own storage.
 *
 * Kept when the server was connected, so this never reaches out to
 * somebody else's domain — which is the whole point: the Apps page used to
 * wait on a remote favicon for every row it drew.
 *
 * The same headers the drive uses for a preview. An SVG favicon is a
 * document that could carry script, and `sandbox` is what means it has no
 * origin to run it on.
 */
integrationRoutes.get("/custom/:id/icon", async (c) => {
  const id = c.req.param("id");

  // Scoped to the asker: the id is theirs to know, and a stranger holding
  // one should not learn which servers somebody else has connected.
  const [row] = await getDatabase(c.env.DB)
    .select({ id: mcpServers.id, url: mcpServers.url })
    .from(mcpServers)
    .where(and(eq(mcpServers.userId, c.get("user").id), eq(mcpServers.id, id)));
  if (!row) return c.json({ error: "No such server." }, 404);

  let object = await c.env.DRIVE.get(iconKey(id));

  /*
   * Nothing stored: fetch it now and keep it.
   *
   * Which makes this retroactive — a server connected before icons were
   * kept gets one on the first page that asks — and self-healing for a
   * site that had no favicon then and does now. The cost falls on one
   * request rather than on a migration.
   */
  if (!object) {
    const icon = await fetchIcon(row.url);
    if (!icon) return c.json({ error: "No icon." }, 404);
    await c.env.DRIVE.put(iconKey(id), icon.bytes as unknown as ArrayBuffer, {
      httpMetadata: { contentType: icon.contentType },
    });
    object = await c.env.DRIVE.get(iconKey(id));
    if (!object) return c.json({ error: "No icon." }, 404);
  }

  return new Response(object.body, {
    headers: {
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "content-length": String(object.size),
      // A favicon does not change under its own id; a new one is a new row.
      "cache-control": "private, max-age=604800, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
    },
  });
});

integrationRoutes.delete("/custom/:id", async (c) => {
  const removed = await removeCustomServer(c.env, c.get("user").id, c.req.param("id"));
  return removed ? c.json({ ok: true }) : c.json({ error: "No such server." }, 404);
});

integrationRoutes.get("/", async (c) => {
  return c.json({
    integrations: await listIntegrations(c.env, c.get("user").id),
    servers: await listCustomServers(c.env, c.get("user").id),
    categories: listCategories(),
  });
});

/**
 * Save the OAuth client a person registered with a provider.
 *
 * Separate from connecting, because one client serves every integration from
 * that provider: Gmail and Calendar are the same Google client, so the
 * second one to be connected asks for nothing.
 */
integrationRoutes.post("/oauth-client/:provider", async (c) => {
  if (c.req.param("provider") !== "google") {
    return c.json({ error: "Unknown provider." }, 404);
  }
  const parsed = clientBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A client id and secret are required." }, 400);

  await saveClient(
    c.env,
    c.get("user").id,
    "google",
    parsed.data.clientId,
    parsed.data.clientSecret,
  );
  return c.body(null, 204);
});

integrationRoutes.post("/:id/connect", async (c) => {
  const userId = c.get("user").id;
  const entry = integrationById(c.req.param("id"));
  if (!entry) return c.json({ error: "There is no such integration." }, 404);

  if (entry.auth.kind !== "oauth") {
    const parsed = keyBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "Invalid body." }, 400);

    const result = await connectWithKey(c.env, userId, entry.id, parsed.data.key ?? "");
    if ("error" in result) return c.json(result, 400);
    return c.json({ integration: result });
  }

  /*
   * OAuth needs a client first, and this app cannot make one: Google has no
   * dynamic client registration, so somebody has to create it and paste its
   * id and secret. Saying so here, with the exact redirect URI they have to
   * register, is the difference between a setup that works and a redirect
   * that fails with an error only Google can explain.
   */
  const client = await clientFor(c.env, userId, entry.auth.provider);
  if (!client) {
    return c.json({
      needsClient: {
        provider: entry.auth.provider,
        redirectUri: redirectUri(c.env, entry.id),
        docs: entry.auth.docs,
        scopes: entry.auth.scopes,
      },
    });
  }

  return c.json({ authUrl: await authorizeUrl(c.env, userId, entry, client) });
});

integrationRoutes.delete("/:id", async (c) => {
  const entry = integrationById(c.req.param("id"));
  if (!entry) return c.json({ error: "There is no such integration." }, 404);

  const removed = await disconnect(c.env, c.get("user").id, entry.id);
  if (!removed) return c.json({ error: "Not connected." }, 404);

  return c.body(null, 204);
});
