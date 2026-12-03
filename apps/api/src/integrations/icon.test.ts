import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchIcon, iconCandidates, iconKey } from "./icon.js";

function answering(byUrl: Record<string, { status?: number; type?: string; body?: Uint8Array }>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const found = byUrl[url];
    if (!found) return new Response("", { status: 404 });
    return new Response(found.body ?? new Uint8Array([1, 2, 3]), {
      status: found.status ?? 200,
      headers: found.type ? { "content-type": found.type } : {},
    });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("iconCandidates", () => {
  it("tries the server's own origin first", () => {
    expect(iconCandidates("https://mcp.linear.app/mcp")[0]).toBe(
      "https://mcp.linear.app/favicon.ico",
    );
  });

  it("then the registrable domain, where the picture usually is", () => {
    expect(iconCandidates("https://mcp.linear.app/mcp")[1]).toBe("https://linear.app/favicon.ico");
  });

  it("does not invent a parent for a bare domain", () => {
    expect(iconCandidates("https://example.com/mcp")).toEqual(["https://example.com/favicon.ico"]);
  });

  it("returns nothing for something that is not a URL", () => {
    expect(iconCandidates("not a url")).toEqual([]);
  });
});

describe("fetchIcon", () => {
  it("takes the first candidate that answers with an image", async () => {
    vi.stubGlobal(
      "fetch",
      answering({ "https://mcp.example.com/favicon.ico": { type: "image/png" } }),
    );

    expect(await fetchIcon("https://mcp.example.com/mcp")).toMatchObject({
      contentType: "image/png",
    });
  });

  it("falls back to the apex when the subdomain has none", async () => {
    vi.stubGlobal("fetch", answering({ "https://example.com/favicon.ico": { type: "image/png" } }));

    expect(await fetchIcon("https://mcp.example.com/mcp")).toMatchObject({
      contentType: "image/png",
    });
  });

  it("ignores a content type that is not an image", async () => {
    // A site that answers 200 with an HTML error page, which is common.
    vi.stubGlobal("fetch", answering({ "https://example.com/favicon.ico": { type: "text/html" } }));

    expect(await fetchIcon("https://example.com/mcp")).toBeNull();
  });

  it("drops the charset before judging the type", async () => {
    vi.stubGlobal(
      "fetch",
      answering({ "https://example.com/favicon.ico": { type: "image/svg+xml; charset=utf-8" } }),
    );

    expect(await fetchIcon("https://example.com/mcp")).toMatchObject({
      contentType: "image/svg+xml",
    });
  });

  it("refuses something too large to be a favicon", async () => {
    vi.stubGlobal(
      "fetch",
      answering({
        "https://example.com/favicon.ico": {
          type: "image/png",
          body: new Uint8Array(300 * 1024),
        },
      }),
    );

    expect(await fetchIcon("https://example.com/mcp")).toBeNull();
  });

  it("refuses an empty body that claims to be an image", async () => {
    vi.stubGlobal(
      "fetch",
      answering({
        "https://example.com/favicon.ico": { type: "image/png", body: new Uint8Array() },
      }),
    );

    expect(await fetchIcon("https://example.com/mcp")).toBeNull();
  });

  it("is null rather than throwing when the site is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("dns");
      }),
    );

    expect(await fetchIcon("https://example.com/mcp")).toBeNull();
  });
});

describe("iconKey", () => {
  it("stays outside the prefix the drive owns, so it is not somebody's file", () => {
    // Everything user-facing lives under `u/<userId>/`.
    expect(iconKey("abc")).toBe("icons/servers/abc");
    expect(iconKey("abc").startsWith("u/")).toBe(false);
  });
});
