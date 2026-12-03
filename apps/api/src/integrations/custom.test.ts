import { afterEach, describe, expect, it, vi } from "vitest";
import { checkUrl, headersFor, probe } from "./custom.js";
import { resourceMetadataFrom } from "./custom-oauth.js";

/** An `initialize` answer, in whichever shape a server chooses. */
function server(options: {
  status?: number;
  challenge?: string;
  body?: string;
  toolsStatus?: number;
}) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    const isTools = body.includes("tools/list");
    const headers = new Headers({ "content-type": "application/json" });
    if (options.challenge) headers.set("www-authenticate", options.challenge);

    if (isTools) {
      return new Response(
        options.toolsStatus && options.toolsStatus >= 400
          ? JSON.stringify({ jsonrpc: "2.0", id: 2, error: { code: -32600, message: "no" } })
          : JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              result: { tools: [{ name: "a" }, { name: "b" }] },
            }),
        { status: options.toolsStatus ?? 200, headers },
      );
    }
    return new Response(options.body ?? "", { status: options.status ?? 200, headers });
  });
}

const RESULT = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  result: { protocolVersion: "2025-06-18", serverInfo: { name: "DeepWiki", version: "4.0.2" } },
});

afterEach(() => vi.unstubAllGlobals());

describe("checkUrl", () => {
  it("accepts an ordinary https URL", () => {
    expect(checkUrl("https://mcp.example.com/mcp")).toEqual({
      url: "https://mcp.example.com/mcp",
    });
  });

  it("refuses http, because the token would travel in the clear", () => {
    expect(checkUrl("http://mcp.example.com/mcp")).toEqual({
      error: expect.stringContaining("https"),
    });
  });

  it("refuses loopback and private addresses", () => {
    // This URL is fetched by our server on a stranger's say-so, which is
    // the shape of every SSRF.
    for (const host of [
      "https://localhost/mcp",
      "https://127.0.0.1/mcp",
      "https://10.1.2.3/mcp",
      "https://192.168.0.5/mcp",
      "https://172.16.4.4/mcp",
      "https://169.254.169.254/latest",
      "https://printer.local/mcp",
    ]) {
      expect(checkUrl(host), host).toHaveProperty("error");
    }
  });

  it("refuses something that is not a URL at all", () => {
    expect(checkUrl("not a url")).toHaveProperty("error");
  });
});

describe("probe", () => {
  it("reports an open server, with its own name and its tool count", async () => {
    vi.stubGlobal("fetch", server({ body: RESULT }));

    expect(await probe("https://mcp.deepwiki.com/mcp")).toEqual({
      reachable: true,
      needsAuth: false,
      name: "DeepWiki",
      tools: 2,
    });
  });

  it("reads a server-sent-events frame as readily as plain JSON", async () => {
    // DeepWiki answers initialize as a single SSE frame.
    vi.stubGlobal("fetch", server({ body: `event: message\ndata: ${RESULT}\n\n` }));

    expect(await probe("https://mcp.deepwiki.com/mcp")).toMatchObject({
      needsAuth: false,
      name: "DeepWiki",
    });
  });

  it("reports a 401 with a bearer challenge as OAuth", async () => {
    // Linear and Sentry both answer exactly this.
    vi.stubGlobal(
      "fetch",
      server({
        status: 401,
        body: "",
        challenge:
          'Bearer realm="OAuth", resource_metadata="https://mcp.linear.app/.well-known/oauth-protected-resource/mcp"',
      }),
    );

    expect(await probe("https://mcp.linear.app/mcp")).toEqual({
      reachable: true,
      needsAuth: true,
      name: "mcp.linear.app",
      oauth: true,
    });
  });

  it("believes a result that arrives with a 403 attached", async () => {
    /*
     * Google's Workspace servers answer with a complete, valid result and a
     * 403. Calling that "authentication required" would send somebody off
     * to find a token for a server that just answered them.
     */
    vi.stubGlobal("fetch", server({ status: 403, body: RESULT }));

    expect(await probe("https://example.com/mcp")).toMatchObject({ needsAuth: false });
  });

  it("treats an open handshake with closed tools as needing auth", async () => {
    vi.stubGlobal("fetch", server({ body: RESULT, toolsStatus: 401 }));

    expect(await probe("https://example.com/mcp")).toMatchObject({
      reachable: true,
      needsAuth: true,
    });
  });

  it("falls back to the host when the server does not name itself", async () => {
    vi.stubGlobal("fetch", server({ body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) }));

    expect(await probe("https://www.example.com/mcp")).toMatchObject({ name: "example.com" });
  });

  it("reports an unreachable server rather than throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );

    expect(await probe("https://example.com/mcp")).toEqual({
      reachable: false,
      error: "Could not reach that server.",
    });
  });

  it("does not fetch a blocked address at all", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    expect(await probe("https://127.0.0.1/mcp")).toHaveProperty("reachable", false);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("resourceMetadataFrom", () => {
  it("pulls the metadata URL out of a challenge", () => {
    expect(
      resourceMetadataFrom(
        'Bearer realm="OAuth", resource_metadata="https://a.test/.well-known/x", scope="read"',
      ),
    ).toBe("https://a.test/.well-known/x");
  });

  it("is null when there is no challenge, or none that says", () => {
    expect(resourceMetadataFrom(null)).toBeNull();
    expect(resourceMetadataFrom("Basic realm=x")).toBeNull();
  });
});

describe("headersFor", () => {
  it("sends nothing for an open server", () => {
    expect(headersFor("none", "")).toEqual({});
  });

  it("sends a bearer for a token", () => {
    expect(headersFor("apiKey", "k-123")).toEqual({ authorization: "Bearer k-123" });
    expect(headersFor("oauth", "ya29.x")).toEqual({ authorization: "Bearer ya29.x" });
  });

  it("sends custom headers, lower-cased", () => {
    expect(
      headersFor("headers", JSON.stringify({ "X-Api-Key": "k", Accept: "application/json" })),
    ).toEqual({
      "x-api-key": "k",
      accept: "application/json",
    });
  });

  it("drops a nameless header rather than sending an empty one", () => {
    expect(headersFor("headers", JSON.stringify({ "  ": "v", "X-Ok": "1" }))).toEqual({
      "x-ok": "1",
    });
  });

  it("sends nothing when the stored headers cannot be read", () => {
    expect(headersFor("headers", "not json")).toEqual({});
  });
});
