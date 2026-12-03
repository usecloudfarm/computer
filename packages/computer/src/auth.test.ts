import { describe, expect, it } from "vitest";
import { z } from "zod";
import { apiKey, basic, defineAuth, noAuth, oauth } from "./auth.js";
import { createAction, createApp } from "./define.js";
import { Computer } from "./computer.js";
import { MemoryStorage } from "./vfs.js";

const ping = () =>
  createAction({
    summary: "Fetch the current user.",
    useCases: ["who am i", "check the token"],
    sideEffects: "read",
    input: z.object({}),
    output: z.object({ ok: z.boolean() }),
    example: "{}",
    handler: async (_input, context) => context.http.get<{ ok: boolean }>("me"),
  });

const sign = (scheme: Parameters<typeof build>[0], input: unknown) =>
  build(scheme)(input as never).authorize(new Request("https://api.test/thing"));

function build(scheme: ReturnType<typeof apiKey>) {
  return createApp({
    id: "demo",
    description: "A demo app.",
    auth: scheme,
    http: () => ({ baseUrl: "https://api.test" }),
    actions: { ping: ping() },
  });
}

describe("apiKey", () => {
  it("signs with a bearer header by default", () => {
    expect(sign(apiKey(), { apiKey: "k-123" }).headers.get("authorization")).toBe("Bearer k-123");
  });

  it("sends the raw key when the API wants no prefix", () => {
    const app = createApp({
      id: "demo",
      description: "A demo app.",
      auth: apiKey({ prefix: "" }),
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({ apiKey: "k-123" });

    expect(app.authorize(new Request("https://api.test/x")).headers.get("authorization")).toBe(
      "k-123",
    );
  });

  it("can place the key in a header other than authorization", () => {
    const app = createApp({
      id: "demo",
      description: "A demo app.",
      auth: apiKey({ header: "x-api-key", prefix: "" }),
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({ apiKey: "k-123" });

    expect(app.authorize(new Request("https://api.test/x")).headers.get("x-api-key")).toBe("k-123");
  });

  it("can place the key in the query string, preserving existing parameters", () => {
    const app = createApp({
      id: "demo",
      description: "A demo app.",
      auth: apiKey({ query: "token" }),
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({ apiKey: "k-123" });

    const url = new URL(app.authorize(new Request("https://api.test/x?page=2")).url);
    expect(url.searchParams.get("token")).toBe("k-123");
    expect(url.searchParams.get("page")).toBe("2");
  });

  it("rejects a missing key at construction, not at first request", () => {
    expect(() => build(apiKey())({ apiKey: "" } as never)).toThrow(/invalid credentials/);
  });
});

describe("basic", () => {
  it("encodes the pair, including non-latin1 characters", () => {
    const app = createApp({
      id: "demo",
      description: "A demo app.",
      auth: basic(),
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({ username: "ada", password: "pâssword" });

    const header = app.authorize(new Request("https://api.test/x")).headers.get("authorization");
    expect(header).toMatch(/^Basic /);
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(header!.slice(6)), (c) => c.codePointAt(0)!),
    );
    expect(decoded).toBe("ada:pâssword");
  });
});

const oauthApp = (input: Record<string, unknown>) =>
  createApp({
    id: "demo",
    description: "A demo app.",
    auth: oauth(),
    allowedHosts: () => ["api.test"],
    actions: { ping: ping() },
  })(input as never);

describe("oauth", () => {
  it("signs with the access token", () => {
    expect(
      oauthApp({ accessToken: "at-1" })
        .authorize(new Request("https://api.test/x"))
        .headers.get("authorization"),
    ).toBe("Bearer at-1");
  });

  it("accepts a refresh token and expiry as part of the stored shape", () => {
    expect(() =>
      oauthApp({ accessToken: "at-1", refreshToken: "rt-1", expiresAt: Date.now() + 60_000 }),
    ).not.toThrow();
  });

  it("fails loudly on an expired token rather than letting it 401", () => {
    const expired = oauthApp({ accessToken: "at-1", expiresAt: Date.now() - 1 });
    expect(() => expired.authorize(new Request("https://api.test/x"))).toThrow(/expired/);
  });

  it("offers no refresh() when the app defines no refresh mechanism", () => {
    // Absent rather than throwing, so a host can schedule a renewal only
    // for the apps that can actually do one.
    expect(oauthApp({ accessToken: "at-1" }).refresh).toBeUndefined();
  });

  it("tells you to rebuild, not to refresh, when there is no refresh to call", () => {
    const expired = oauthApp({ accessToken: "at-1", expiresAt: Date.now() - 1 });
    expect(() => expired.authorize(new Request("https://api.test/x"))).toThrow(/Rebuild it/);
  });
});

describe("noAuth", () => {
  it("builds an app that signs nothing", () => {
    const app = createApp({
      id: "demo",
      description: "A public API.",
      auth: noAuth(),
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({});

    expect(
      app.authorize(new Request("https://api.test/x")).headers.get("authorization"),
    ).toBeNull();
  });
});

describe("a custom scheme", () => {
  it("can transform the developer's input into a different stored credential", () => {
    const scheme = defineAuth({
      kind: "team-token",
      input: z.object({ team: z.string(), secret: z.string() }),
      credentials: z.object({ token: z.string() }),
      toCredentials: ({ team, secret }) => ({ token: `${team}:${secret}` }),
      authorize: (request, { token }) => {
        const signed = new Request(request);
        signed.headers.set("authorization", `Token ${token}`);
        return signed;
      },
    });

    const app = createApp({
      id: "demo",
      description: "A demo app.",
      auth: scheme,
      allowedHosts: () => ["api.test"],
      actions: { ping: ping() },
    })({ team: "eng", secret: "s3cret" });

    expect(app.authorize(new Request("https://api.test/x")).headers.get("authorization")).toBe(
      "Token eng:s3cret",
    );
    expect(app.auth?.kind).toBe("team-token");
  });
});

describe("auth through a Computer", () => {
  it("signs a real action's request without the handler ever seeing the token", async () => {
    const seen: Request[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      seen.push(request);
      return new Response(JSON.stringify({ ok: true }));
    }) as typeof fetch;

    try {
      const computer = new Computer({
        storage: new MemoryStorage(),
        apps: [build(apiKey())({ apiKey: "k-secret" })],
      });
      const workspace = await computer.createWorkspace("u");
      const result = await workspace.run("demo.ping", {});

      expect(result).toEqual({ status: "ok", value: { ok: true } });
      expect(seen[0]?.headers.get("authorization")).toBe("Bearer k-secret");
      expect(JSON.stringify(result)).not.toContain("k-secret");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("merges the auth input with the options schema in one parameter", () => {
    const factory = createApp({
      id: "demo",
      description: "A demo app.",
      auth: apiKey(),
      options: z.object({ baseUrl: z.string().url().optional() }),
      http: ({ baseUrl }) => ({ baseUrl: baseUrl ?? "https://api.test" }),
      actions: { ping: ping() },
    });

    expect(factory({ apiKey: "k" }).allowedHosts).toContain("api.test");
    expect(factory({ apiKey: "k", baseUrl: "https://proxy.test/v1" }).allowedHosts).toContain(
      "proxy.test",
    );
  });

  it("refuses an app that both declares a scheme and signs by hand", () => {
    expect(() =>
      createApp({
        id: "demo",
        description: "A demo app.",
        auth: apiKey(),
        authorize: (request) => request,
        allowedHosts: () => ["api.test"],
        actions: { ping: ping() },
      }),
    ).toThrow(/both auth and authorize/);
  });
});

type Renew = NonNullable<Parameters<typeof oauth>[0]["refresh"]>;

const refreshable = (renew: Renew, input: Record<string, unknown> = REFRESHABLE) =>
  createApp({
    id: "demo",
    description: "A demo app.",
    auth: oauth({ refresh: renew }),
    http: () => ({ baseUrl: "https://api.test" }),
    actions: { ping: ping() },
  })(input as never);

const REFRESHABLE = { accessToken: "at-1", refreshToken: "rt-1" };

const bearer = (app: { authorize: (request: Request) => Request }) =>
  app.authorize(new Request("https://api.test/x")).headers.get("authorization");

describe("oauth refresh", () => {
  it("signs later requests with the new token, on the same app object", async () => {
    const app = refreshable(async () => ({ accessToken: "at-2" }));

    expect(bearer(app)).toBe("Bearer at-1");
    await app.refresh?.();
    // The point of mutating in place: an app already registered with a
    // Computer keeps working, rather than signing with a dead token.
    expect(bearer(app)).toBe("Bearer at-2");
  });

  it("hands the refresh the current credentials, including the client", async () => {
    let seen: Record<string, unknown> | undefined;
    const app = refreshable(
      async (credentials) => {
        seen = credentials as Record<string, unknown>;
        return { accessToken: "at-2" };
      },
      { accessToken: "at-1", refreshToken: "rt-1", clientId: "cid", clientSecret: "secret" },
    );

    await app.refresh?.();

    expect(seen).toMatchObject({ refreshToken: "rt-1", clientId: "cid", clientSecret: "secret" });
  });

  it("keeps the old refresh token when the provider returns none", async () => {
    // Google returns refresh_token on first consent only. A scheme that took
    // the response as the whole truth would lose it here and never be able
    // to refresh a second time.
    let seen: string | undefined;
    const app = refreshable(async (credentials) => {
      seen = credentials.refreshToken;
      return { accessToken: "at-next" };
    });

    await app.refresh?.();
    await app.refresh?.();

    expect(seen).toBe("rt-1");
    expect(bearer(app)).toBe("Bearer at-next");
  });

  it("reports the new expiry so a host can schedule the next refresh", async () => {
    const expiresAt = Date.now() + 3_600_000;
    const app = refreshable(async () => ({ accessToken: "at-2", expiresAt }));

    expect(await app.refresh?.()).toEqual({ expiresAt });
  });

  it("clears the expiry check, so an expired app works again after a refresh", async () => {
    const app = refreshable(async () => ({ accessToken: "at-2", expiresAt: Date.now() + 60_000 }), {
      accessToken: "at-1",
      refreshToken: "rt-1",
      expiresAt: Date.now() - 1,
    });

    expect(() => bearer(app)).toThrow(/expired/);
    await app.refresh?.();
    expect(bearer(app)).toBe("Bearer at-2");
  });

  it("points at refresh() in the expiry error once a refresh exists", () => {
    const app = refreshable(async () => ({ accessToken: "at-2" }), {
      accessToken: "at-1",
      refreshToken: "rt-1",
      expiresAt: Date.now() - 1,
    });

    expect(() => bearer(app)).toThrow(/Call refresh\(\)/);
  });

  it("keeps the old credentials when the refresh returns something unusable", async () => {
    const app = refreshable(async () => ({ accessToken: "" }) as never);

    await expect(app.refresh?.()).rejects.toThrow();
    // A failed refresh must not leave the app holding a broken token.
    expect(bearer(app)).toBe("Bearer at-1");
  });

  it("keeps the old credentials when the refresh itself throws", async () => {
    const app = refreshable(async () => {
      throw new Error("the provider revoked it");
    });

    await expect(app.refresh?.()).rejects.toThrow(/revoked/);
    expect(bearer(app)).toBe("Bearer at-1");
  });

  it("keeps the refreshed token out of everything but a signed request", async () => {
    const app = refreshable(async () => ({ accessToken: "at-2" }));
    await app.refresh?.();

    // The app is what a host holds and a catalogue serialises. The token
    // must stay reachable only through authorize(), before and after a
    // refresh — a cell that can change is still a cell nothing else reads.
    expect(JSON.stringify(app)).not.toContain("at-2");
    expect(JSON.stringify(app.auth)).not.toContain("at-2");
    expect(Object.values(app).join(" ")).not.toContain("at-2");
    expect(bearer(app)).toBe("Bearer at-2");
  });

  it("reaches a Computer that was handed the app before the refresh", async () => {
    const app = refreshable(async () => ({ accessToken: "at-2" }));
    const computer = new Computer({ apps: [app], storage: new MemoryStorage() });
    const workspace = await computer.createWorkspace("u1");

    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      calls.push(request.headers.get("authorization") ?? "");
      return new Response(JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    try {
      await workspace.run("demo.ping", {});
      await app.refresh?.();
      await workspace.run("demo.ping", {});
    } finally {
      globalThis.fetch = original;
    }

    // The whole reason refresh mutates in place rather than returning a new
    // App: the Computer holds the one it was given.
    expect(calls).toEqual(["Bearer at-1", "Bearer at-2"]);
  });
});
