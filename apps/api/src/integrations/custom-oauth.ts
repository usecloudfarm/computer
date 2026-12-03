/**
 * OAuth for a server nobody registered in advance.
 *
 * A catalog integration has an OAuth client somebody created by hand in
 * Google's console. A server typed into a dialog has none, and cannot: the
 * person adding it has no account with whoever runs it, and we are not going
 * to ask them to go and make a client first.
 *
 * MCP's answer is three discovery steps and a registration, all of which the
 * server advertises:
 *
 *   1. The 401 carries `resource_metadata` (RFC 9728) — where to ask about
 *      this resource.
 *   2. That document names its authorization servers (RFC 8414), whose own
 *      metadata gives the authorize, token and registration endpoints.
 *   3. `registration_endpoint` (RFC 7591) hands out a client id on the spot.
 *
 * Then it is an ordinary authorization-code flow with PKCE. Verified against
 * Linear's and Sentry's servers, both of which support every step.
 */

export type Discovered = {
  authorizeUrl: string;
  tokenUrl: string;
  registerUrl: string | null;
  scopes: string[];
  resource: string;
};

const TIMEOUT = 10_000;

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** `Bearer realm="…", resource_metadata="https://…"` → the URL. */
export function resourceMetadataFrom(challenge: string | null): string | null {
  const found = /resource_metadata="([^"]+)"/i.exec(challenge ?? "");
  return found?.[1] ?? null;
}

/**
 * Follow the server's own advertisements to its authorization server.
 *
 * The well-known paths are tried in the order the specs intend: the
 * path-suffixed form first, because an authorization server may host several
 * resources, then the plain one, then OpenID's. A server that answers none
 * of them cannot be connected this way, and saying so is better than
 * guessing an endpoint and failing at the consent screen.
 */
export async function discover(
  serverUrl: string,
  challenge: string | null,
): Promise<Discovered | { error: string }> {
  const metadataUrl = resourceMetadataFrom(challenge) ?? defaultResourceMetadata(serverUrl);

  const resource = await getJson<{
    resource?: string;
    authorization_servers?: string[];
    scopes_supported?: string[];
  }>(metadataUrl);

  const issuer = resource?.authorization_servers?.[0] ?? new URL(serverUrl).origin;

  const base = issuer.replace(/\/$/, "");
  const suffix = new URL(serverUrl).pathname.replace(/\/$/, "");
  const candidates = [
    ...(suffix && suffix !== "/"
      ? [`${base}/.well-known/oauth-authorization-server${suffix}`]
      : []),
    `${base}/.well-known/oauth-authorization-server`,
    `${base}/.well-known/openid-configuration`,
  ];

  for (const candidate of candidates) {
    const meta = await getJson<{
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
      scopes_supported?: string[];
    }>(candidate);

    if (meta?.authorization_endpoint && meta.token_endpoint) {
      return {
        authorizeUrl: meta.authorization_endpoint,
        tokenUrl: meta.token_endpoint,
        registerUrl: meta.registration_endpoint ?? null,
        scopes: resource?.scopes_supported ?? meta.scopes_supported ?? [],
        resource: resource?.resource ?? serverUrl,
      };
    }
  }

  return {
    error: "That server asks for OAuth but does not publish where to get a token.",
  };
}

/** RFC 9728's default location, for a server that sends no challenge. */
function defaultResourceMetadata(serverUrl: string): string {
  const url = new URL(serverUrl);
  const path = url.pathname.replace(/\/$/, "");
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/**
 * Ask the authorization server for a client of our own.
 *
 * Public, with no secret: this client is a browser redirect and a token
 * exchange, and PKCE is what protects the exchange. A server that insists on
 * issuing a secret is accommodated — some do — and it is sealed like any
 * other credential.
 */
export async function register(
  registerUrl: string,
  redirect: string,
): Promise<{ clientId: string; clientSecret: string | null } | { error: string }> {
  try {
    const response = await fetch(registerUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT),
      body: JSON.stringify({
        client_name: "cloudfarm",
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });

    const body = (await response.json().catch(() => null)) as {
      client_id?: string;
      client_secret?: string;
      error_description?: string;
      error?: string;
    } | null;

    if (!body?.client_id) {
      const why = body?.error_description ?? body?.error ?? `HTTP ${response.status}`;
      return { error: `That server would not register a client: ${why}` };
    }
    return { clientId: body.client_id, clientSecret: body.client_secret ?? null };
  } catch {
    return { error: "Could not reach that server's registration endpoint." };
  }
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** A PKCE pair. The verifier is kept; only its hash is sent to the browser. */
export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

export function consentUrl(options: {
  discovered: Discovered;
  clientId: string;
  redirect: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL(options.discovered.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirect);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.discovered.scopes.length > 0) {
    url.searchParams.set("scope", options.discovered.scopes.join(" "));
  }
  /*
   * RFC 8707. MCP servers use it to bind the token to this resource, and an
   * authorization server that does not know the parameter ignores it.
   */
  url.searchParams.set("resource", options.discovered.resource);
  return url.toString();
}

export type Tokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
};

export async function exchange(options: {
  tokenUrl: string;
  clientId: string;
  clientSecret: string | null;
  redirect: string;
  resource: string;
  code: string;
  verifier: string;
}): Promise<Tokens | { error: string }> {
  return await token(options.tokenUrl, {
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirect,
    client_id: options.clientId,
    code_verifier: options.verifier,
    resource: options.resource,
    ...(options.clientSecret ? { client_secret: options.clientSecret } : {}),
  });
}

export async function refresh(options: {
  tokenUrl: string;
  clientId: string;
  clientSecret: string | null;
  resource: string;
  refreshToken: string;
}): Promise<Tokens | { error: string }> {
  return await token(options.tokenUrl, {
    grant_type: "refresh_token",
    refresh_token: options.refreshToken,
    client_id: options.clientId,
    resource: options.resource,
    ...(options.clientSecret ? { client_secret: options.clientSecret } : {}),
  });
}

async function token(
  url: string,
  form: Record<string, string>,
): Promise<Tokens | { error: string }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(TIMEOUT),
    });

    const body = (await response.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    } | null;

    if (!body?.access_token) {
      const why = body?.error_description ?? body?.error ?? `HTTP ${response.status}`;
      return { error: `The token exchange failed: ${why}` };
    }

    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? null,
      // A minute of slack, so a token cannot expire mid-request.
      expiresAt:
        typeof body.expires_in === "number" ? Date.now() + (body.expires_in - 60) * 1000 : null,
    };
  } catch {
    return { error: "Could not reach the token endpoint." };
  }
}
