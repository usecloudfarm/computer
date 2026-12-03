import { z } from "zod";

/**
 * Auth schemes.
 *
 * An `AuthScheme` answers four questions in one object:
 *
 * 1. **What does the developer pass?** `input` — the schema for
 *    `slack({ apiKey: "xoxb-…" })`. Validated at construction, so a missing
 *    token is a clear error at wiring time rather than a 401 mid-task.
 * 2. **What is stored?** `credentials` — the shape a credential store (or, in
 *    v1, a closure) holds. It is deliberately separate from `input`: a user
 *    pastes a token, but an OAuth app stores an access token, a refresh token
 *    and an expiry, and those are not the same thing.
 * 3. **How do you get from one to the other?** `toCredentials`.
 * 4. **How is a request signed?** `authorize`, which receives the credentials
 *    and returns a new Request.
 *
 * The credentials are never put on `ActionContext`. A handler signs requests
 * by using `context.http` / `context.fetch`, which run `authorize` for it —
 * so the token is reachable only by the scheme, never a value a handler can
 * read, log, return, or leak into code mode. That property is the reason this
 * indirection exists at all; an app that simply closed over a string would be
 * shorter and strictly worse.
 */
export interface AuthScheme<Input = unknown, Credentials = unknown> {
  /** Identifies the scheme in errors and, later, in a credential store. */
  readonly kind: string;
  /** What the developer passes when constructing the app. */
  readonly input: z.ZodType<Input>;
  /** What is held on their behalf. */
  readonly credentials: z.ZodType<Credentials>;
  /** Input as given → credentials as stored. */
  toCredentials(input: Input): Credentials;
  /** Signs one request. Called per request, never memoised into a header map. */
  authorize(request: Request, credentials: Credentials): Request;
  /**
   * Exchanges the credentials for fresher ones.
   *
   * Optional, because most schemes have nothing to refresh: an API key is
   * the same key tomorrow. A scheme that declares it makes `app.refresh()`
   * available; one that does not leaves it undefined, so a host can tell
   * the difference without catching an error.
   *
   * It returns the complete new credentials rather than a patch, so the
   * scheme decides what carries over — which matters, because several
   * providers return a new access token and no refresh token, and the old
   * one has to survive.
   */
  refresh?(credentials: Credentials): Promise<Credentials>;
}

/** Keeps `AuthScheme`'s two type parameters inferable at the use site. */
export function defineAuth<Input, Credentials>(
  scheme: AuthScheme<Input, Credentials>,
): AuthScheme<Input, Credentials> {
  return scheme;
}

// --- api key ----------------------------------------------------------------

export interface ApiKeyOptions {
  /** Header to carry the key. Defaults to `authorization`. */
  readonly header?: string;
  /**
   * Prepended to the key, with a space. Defaults to `Bearer`; pass `""` for
   * APIs that want the raw key (Linear, for one).
   */
  readonly prefix?: string;
  /** Send it as a query parameter instead of a header. Rare, and weaker. */
  readonly query?: string;
  /** Shown to the developer when the key is missing. */
  readonly describe?: string;
}

export type ApiKeyCredentials = { readonly apiKey: string };

/**
 * A single long-lived secret: `slack({ apiKey: "xoxb-…" })`.
 *
 * A query-parameter key is supported because some APIs demand it, but it is
 * the weaker placement — query strings reach logs, proxies and referrers that
 * headers do not.
 */
export function apiKey(
  options: ApiKeyOptions = {},
): AuthScheme<ApiKeyCredentials, ApiKeyCredentials> {
  const header = options.header ?? "authorization";
  const prefix = options.prefix ?? "Bearer";
  const schema = z.object({
    apiKey: z
      .string()
      .min(1)
      .describe(options.describe ?? "API key or token for this service."),
  });

  return defineAuth({
    kind: "apiKey",
    input: schema,
    credentials: schema,
    toCredentials: (input) => input,
    authorize: (request, credentials) => {
      if (options.query) {
        const url = new URL(request.url);
        url.searchParams.set(options.query, credentials.apiKey);
        return new Request(url, request);
      }
      const authorized = new Request(request);
      authorized.headers.set(
        header,
        prefix ? `${prefix} ${credentials.apiKey}` : credentials.apiKey,
      );
      return authorized;
    },
  });
}

// --- basic ------------------------------------------------------------------

export type BasicCredentials = { readonly username: string; readonly password: string };

/** HTTP Basic. The pair is encoded per request rather than stored pre-encoded. */
export function basic(): AuthScheme<BasicCredentials, BasicCredentials> {
  const schema = z.object({
    username: z.string().min(1),
    password: z.string().min(1).describe("Password or personal access token."),
  });

  return defineAuth({
    kind: "basic",
    input: schema,
    credentials: schema,
    toCredentials: (input) => input,
    authorize: (request, credentials) => {
      const authorized = new Request(request);
      authorized.headers.set(
        "authorization",
        `Basic ${encodeBase64(`${credentials.username}:${credentials.password}`)}`,
      );
      return authorized;
    },
  });
}

/** `btoa` is in both runtimes, but is latin1-only; encode UTF-8 ourselves. */
function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// --- oauth ------------------------------------------------------------------

export interface OAuthOptions {
  /** Scopes this app needs. Metadata today; the consent URL builder when the flow lands. */
  readonly scopes?: readonly string[];
  readonly authorizeUrl?: string;
  readonly tokenUrl?: string;
  readonly describe?: string;
  /**
   * How this app gets a fresher access token.
   *
   * Written by whoever defines the app, because only they know the
   * provider: which endpoint, which grant, what comes back. It is handed
   * the current credentials — including the refresh token and the client —
   * and returns whatever changed.
   *
   * Leave it out and the app simply has no `refresh()`; an expired token
   * then fails with a message saying so, as before.
   *
   * ```ts
   * oauth({
   *   refresh: async ({ refreshToken, clientId, clientSecret }) => {
   *     const r = await fetch(TOKEN_URL, { ... });
   *     const { access_token, expires_in } = await r.json();
   *     return { accessToken: access_token, expiresAt: Date.now() + expires_in * 1000 };
   *   },
   * })
   * ```
   */
  readonly refresh?: (
    credentials: OAuthCredentials,
  ) => Promise<Partial<OAuthCredentials> & { accessToken: string }>;
}

const OAUTH = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  /** Epoch milliseconds. Absent means unknown, not "never expires". */
  expiresAt: z.number().int().positive().optional(),
  /**
   * The OAuth client, when the app refreshes its own tokens.
   *
   * A refresh is a request to the provider's token endpoint authenticated
   * as the client, so the client is part of what has to be held — it is a
   * credential, and it belongs here with the others rather than in options,
   * where a handler could read it.
   */
  clientId: z.string().min(1).optional(),
  clientSecret: z.string().min(1).optional(),
});
export type OAuthCredentials = z.infer<typeof OAUTH>;

/**
 * OAuth 2 credentials, and optionally how to refresh them.
 *
 * The consent redirect is still the host's job — this scheme never opens a
 * browser. What it does own is the token's whole life after consent: it
 * validates the credential shape, signs each request with the access token,
 * and, when the app defines `refresh`, exchanges an expiring token for a
 * fresh one through `app.refresh()`.
 *
 * Refresh is the app's to define rather than this scheme's because there is
 * no single way to do it. The grant type, the endpoint, whether the client
 * secret goes in the body or in a Basic header, whether a new refresh token
 * comes back — all of it is per provider, and a generic implementation would
 * be wrong for most of them while looking right.
 *
 * `expiresAt` is checked on use, so an expired token fails with a clear
 * message rather than an opaque 401 — and the message differs depending on
 * whether a refresh exists, because "call refresh()" and "get a new token"
 * are different instructions to whoever is reading the error.
 */
export function oauth(options: OAuthOptions = {}): AuthScheme<OAuthCredentials, OAuthCredentials> {
  const schema = OAUTH.extend({
    accessToken: z
      .string()
      .min(1)
      .describe(options.describe ?? "OAuth 2 access token."),
  });
  const { refresh } = options;

  return defineAuth({
    kind: "oauth2",
    input: schema,
    credentials: schema,
    toCredentials: (input) => input,
    authorize: (request, credentials) => {
      if (credentials.expiresAt !== undefined && credentials.expiresAt <= Date.now()) {
        throw new Error(
          refresh
            ? "The OAuth access token expired. Call refresh() on the app before using it again."
            : "The OAuth access token expired, and this app defines no refresh. Rebuild it with a fresh token.",
        );
      }
      const authorized = new Request(request);
      authorized.headers.set("authorization", `Bearer ${credentials.accessToken}`);
      return authorized;
    },
    /*
     * The result is merged over the old credentials, not substituted for
     * them. Several providers — Google among them — return a refresh token
     * only on the first consent and omit it from every refresh after, so a
     * scheme that took the response as the whole truth would throw away the
     * one thing it needs to refresh again. The client is carried over for
     * the same reason: the refresh function is handed it, not asked for it.
     */
    ...(refresh
      ? {
          refresh: async (credentials: OAuthCredentials) =>
            schema.parse({ ...credentials, ...(await refresh(credentials)) }),
        }
      : {}),
  });
}

// --- none -------------------------------------------------------------------

/** For public APIs. Explicit, so "no auth" is a decision rather than an omission. */
export function noAuth(): AuthScheme<Record<string, never>, Record<string, never>> {
  const schema = z.object({});
  return defineAuth({
    kind: "none",
    input: schema,
    credentials: schema,
    toCredentials: () => ({}),
    authorize: (request) => request,
  });
}
