import { afterEach, describe, expect, it, vi } from "vitest";
import { Computer } from "@cloudfarm/computer";
import { gmail } from "./index.js";

const TOKEN = "ya29.test-access-token";

/** Replaces global fetch, so no test here reaches Google. */
function mockFetch(handler: (url: string, body: Record<string, unknown>) => unknown) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = await request.clone().text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    return new Response(JSON.stringify(handler(request.url, body)), {
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

async function workspace() {
  const computer = new Computer({ apps: [gmail({ accessToken: TOKEN })] });
  return await computer.createWorkspace("u1");
}

/** Gmail hands back base64url, and `-`/`_` are the characters that bite. */
function base64url(text: string) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

afterEach(() => vi.unstubAllGlobals());

describe("gmail", () => {
  it("sends the access token as a bearer on the Gmail host", async () => {
    const spy = mockFetch(() => ({ emailAddress: "a@b.com", messagesTotal: 2, threadsTotal: 1 }));
    const ws = await workspace();

    await ws.run("gmail.getProfile", {});

    const request = spy.mock.calls[0]?.[0] as Request;
    expect(new URL(request.url).host).toBe("gmail.googleapis.com");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("searches threads and reports the newest message of each", async () => {
    mockFetch((url) =>
      url.includes("/threads?")
        ? { threads: [{ id: "t1" }] }
        : {
            messages: [
              {
                snippet: "about the role",
                payload: {
                  headers: [
                    { name: "Subject", value: "Senior engineer" },
                    { name: "From", value: "sam@acme.com" },
                    { name: "Date", value: "Sat, 29 Nov 2026 09:00:00 +0000" },
                  ],
                },
              },
            ],
          },
    );
    const ws = await workspace();

    const result = await ws.run("gmail.searchThreads", { query: "from:sam", limit: 5 });

    expect(result).toMatchObject({
      status: "ok",
      value: {
        threads: [
          {
            threadId: "t1",
            subject: "Senior engineer",
            from: "sam@acme.com",
            snippet: "about the role",
          },
        ],
      },
    });
  });

  it("decodes a base64url plain-text body", async () => {
    mockFetch(() => ({
      messages: [
        {
          payload: {
            mimeType: "text/plain",
            headers: [{ name: "Subject", value: "Hello" }],
            body: { data: base64url("Hi there — are you free?") },
          },
        },
      ],
    }));
    const ws = await workspace();

    const result = (await ws.run("gmail.getThread", { threadId: "t1" })) as {
      value: { messages: { body: string }[] };
    };

    expect(result.value.messages[0]?.body).toBe("Hi there — are you free?");
  });

  it("falls back to HTML with the tags stripped when there is no plain part", async () => {
    mockFetch(() => ({
      messages: [
        {
          payload: {
            mimeType: "multipart/alternative",
            parts: [
              {
                mimeType: "text/html",
                body: { data: base64url("<style>a{}</style><p>Hello <b>you</b></p>") },
              },
            ],
          },
        },
      ],
    }));
    const ws = await workspace();

    const result = (await ws.run("gmail.getThread", { threadId: "t1" })) as {
      value: { messages: { body: string }[] };
    };

    expect(result.value.messages[0]?.body).toBe("Hello you");
  });

  it("truncates a long body rather than handing over the whole thing", async () => {
    mockFetch(() => ({
      messages: [
        {
          payload: { mimeType: "text/plain", body: { data: base64url("x".repeat(5000)) } },
        },
      ],
    }));
    const ws = await workspace();

    const result = (await ws.run("gmail.getThread", {
      threadId: "t1",
      maxCharsPerMessage: 200,
    })) as { value: { messages: { body: string }[] } };

    expect(result.value.messages[0]?.body).toContain("[truncated]");
    expect(result.value.messages[0]?.body.length).toBeLessThan(300);
  });

  it("drafts a message as RFC 822 and never sends it", async () => {
    const spy = mockFetch(() => ({ id: "draft-1" }));
    const ws = await workspace();

    const result = (await ws.run("gmail.createDraft", {
      to: "sam@acme.com",
      subject: "Re: role",
      body: "Thanks for getting in touch.",
    })) as { value: { draftId: string; note: string } };

    const request = spy.mock.calls[0]?.[0] as Request;
    expect(new URL(request.url).pathname).toMatch(/\/drafts$/);

    const sent = (await request.clone().json()) as { message: { raw: string } };
    const raw = atob(sent.message.raw.replaceAll("-", "+").replaceAll("_", "/"));
    expect(raw).toContain("To: sam@acme.com");
    expect(raw).toContain("Subject: Re: role");
    expect(raw).toContain("Thanks for getting in touch.");

    expect(result.value.draftId).toBe("draft-1");
    // The promise the action makes in its own words.
    expect(result.value.note).toContain("Nothing has been sent");
  });

  it("refreshes at Google's token endpoint and signs with the new token", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (request.url.includes("oauth2.googleapis.com")) {
        return new Response(JSON.stringify({ access_token: "ya29.fresh", expires_in: 3600 }), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ emailAddress: "a@b.com" }), {
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", spy);

    const app = gmail({
      accessToken: TOKEN,
      refreshToken: "1//rt",
      clientId: "cid.apps.googleusercontent.com",
      clientSecret: "secret",
    });
    const result = await app.refresh?.();

    // `renew` calls fetch(url, init), so the recorded args are not a Request.
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    const sent = new Request(url, init);
    expect(sent.url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(await sent.clone().text());
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("1//rt");
    expect(form.get("client_id")).toBe("cid.apps.googleusercontent.com");

    // A minute of slack, so the token cannot die mid-request.
    expect(result?.expiresAt).toBeLessThan(Date.now() + 3600_000);
    expect(result?.expiresAt).toBeGreaterThan(Date.now() + 3500_000);

    expect(
      app.authorize(new Request("https://gmail.googleapis.com/x")).headers.get("authorization"),
    ).toBe("Bearer ya29.fresh");
  });

  it("can refresh twice, because Google only ever sends the refresh token once", async () => {
    const tokens = ["ya29.second", "ya29.third"];
    const sentRefreshTokens: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        sentRefreshTokens.push(
          new URLSearchParams(await request.clone().text()).get("refresh_token"),
        );
        // Note the absent refresh_token: this is what Google actually returns.
        return new Response(JSON.stringify({ access_token: tokens.shift(), expires_in: 3600 }), {
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const app = gmail({
      accessToken: TOKEN,
      refreshToken: "1//rt",
      clientId: "cid",
      clientSecret: "secret",
    });
    await app.refresh?.();
    await app.refresh?.();

    expect(sentRefreshTokens).toEqual(["1//rt", "1//rt"]);
    expect(
      app.authorize(new Request("https://gmail.googleapis.com/x")).headers.get("authorization"),
    ).toBe("Bearer ya29.third");
  });

  it("says the account has to be reconnected when Google rejects the refresh token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: "invalid_grant",
              error_description: "Token has been expired or revoked.",
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          ),
      ),
    );

    const app = gmail({
      accessToken: TOKEN,
      refreshToken: "1//dead",
      clientId: "cid",
      clientSecret: "secret",
    });

    // Retrying cannot fix invalid_grant, so the error has to say so.
    await expect(app.refresh?.()).rejects.toThrow(/reconnect the account/);
    // And the app still holds the credential it had.
    expect(
      app.authorize(new Request("https://gmail.googleapis.com/x")).headers.get("authorization"),
    ).toBe(`Bearer ${TOKEN}`);
  });

  it("explains what is missing when constructed with an access token alone", async () => {
    const app = gmail({ accessToken: TOKEN });

    await expect(app.refresh?.()).rejects.toThrow(/refreshToken, clientId, clientSecret/);
  });

  it("offers no way to send, so an agent cannot", async () => {
    const computer = new Computer({ apps: [gmail({ accessToken: TOKEN })] });
    const hits = (await computer.search("send an email now")) as {
      actions?: { ref: string }[];
    };
    const refs = (hits.actions ?? []).map((action) => action.ref);

    expect(refs).not.toContain("gmail.send");
    expect(refs).not.toContain("gmail.sendMessage");
    expect(refs).toContain("gmail.createDraft");
  });
});
