import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpTools } from "./agent-integrations.js";
import type { ConnectedServer } from "./integrations/store.js";

/** A server answering `tools/list` with the tools given. */
function listing(tools: { name: string; description?: string; inputSchema?: object }[]) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools } }), {
        headers: { "content-type": "application/json" },
      }),
  );
}

function server(overrides: Partial<ConnectedServer> = {}): ConnectedServer {
  return {
    id: "gmail",
    name: "Gmail",
    kind: "mcp",
    url: "https://mcp.example.com/mcp",
    describes: "Email.",
    token: "t-1",
    ...overrides,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("mcpTools", () => {
  it("registers every tool as deferred, so none is offered up front", async () => {
    vi.stubGlobal("fetch", listing([{ name: "searchThreads" }, { name: "getThread" }]));

    const tools = await mcpTools([server()]);

    expect(tools).toHaveLength(2);
    // The whole arrangement rests on this: registered and searchable, never
    // declared until `tool_search` loads it.
    expect(tools.every((tool) => tool.deferred === true)).toBe(true);
  });

  it("namespaces the name by server, so two apps may both publish `search`", async () => {
    vi.stubGlobal("fetch", listing([{ name: "search" }]));

    const [gmail] = await mcpTools([server()]);
    const [notion] = await mcpTools([server({ id: "notion", name: "Notion" })]);

    expect(gmail?.name).toBe("gmail_search");
    expect(notion?.name).toBe("notion_search");
  });

  it("sanitises a name the API would refuse", async () => {
    vi.stubGlobal("fetch", listing([{ name: "docs.read/page" }]));

    const [tool] = await mcpTools([server({ id: "my-app" })]);

    expect(tool?.name).toBe("my_app_docs_read_page");
    expect(tool?.name).toMatch(/^[a-zA-Z0-9_-]{1,128}$/);
  });

  it("does not prefix a tool that already carries its server's name", async () => {
    // Firecrawl publishes `firecrawl_scrape`; `firecrawl_firecrawl_scrape`
    // helps nobody.
    vi.stubGlobal("fetch", listing([{ name: "firecrawl_scrape" }]));

    const [tool] = await mcpTools([server({ id: "firecrawl", name: "Firecrawl" })]);

    expect(tool?.name).toBe("firecrawl_scrape");
  });

  it("names a custom server's tools after it, not after its UUID", async () => {
    vi.stubGlobal("fetch", listing([{ name: "query" }]));

    const [tool] = await mcpTools([
      server({ id: "d60eb7c3-54f6-4dd6-8493-69d55dae5903", name: "api.sequel.sh" }),
    ]);

    expect(tool?.name).toBe("api_sequel_sh_query");
  });

  it("passes the server's own schema through as the parameters", async () => {
    const inputSchema = {
      type: "object",
      properties: { query: { type: "string", description: "What to look for." } },
      required: ["query"],
    };
    vi.stubGlobal("fetch", listing([{ name: "search", inputSchema }]));

    const [tool] = await mcpTools([server()]);

    // `tool_search` ranks on the descriptions inside this, so it has to
    // arrive intact rather than flattened to a bare object.
    expect(tool?.parameters).toEqual(inputSchema);
  });

  it("says which app a tool came from, since the model sees a flat list", async () => {
    vi.stubGlobal("fetch", listing([{ name: "search", description: "Search the mailbox." }]));

    const [tool] = await mcpTools([server()]);

    expect(tool?.description).toBe("Search the mailbox. (Gmail)");
  });

  it("describes a tool that came with no description of its own", async () => {
    vi.stubGlobal("fetch", listing([{ name: "search" }]));

    const [tool] = await mcpTools([server()]);

    expect(tool?.description).toBe("search, from Gmail.");
  });

  it("skips a server it cannot list rather than losing the others", async () => {
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        call += 1;
        // The first server's handshake fails; the second answers.
        if (call <= 1) throw new Error("unreachable");
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "scrape" }] } }),
          { headers: { "content-type": "application/json" } },
        );
      }),
    );

    const tools = await mcpTools([
      server({ id: "broken", url: "https://down.example.com/mcp" }),
      server({ id: "firecrawl", name: "Firecrawl", url: "https://ok.example.com/mcp" }),
    ]);

    expect(tools.map((tool) => tool.name)).toEqual(["firecrawl_scrape"]);
  });

  it("marks a call unsafe to replay: it is work in the world, not a read", async () => {
    vi.stubGlobal("fetch", listing([{ name: "sendMessage" }]));

    const [tool] = await mcpTools([server()]);

    expect(tool?.replay).toBe("unsafe");
  });

  it("returns nothing when nothing is connected, without reaching the network", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    expect(await mcpTools([])).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
