import { callHttpTool, listHttpTools } from "./integrations/mcp-http.js";
import type { HttpTool } from "./integrations/mcp-http.js";
import { NATIVE } from "./integrations/providers.js";
import type { ConnectedServer } from "./integrations/store.js";
import type { ToolNamespace, ToolRegistration } from "@earendil-works/pi-durable";

/**
 * Connected apps, as deferred tools.
 *
 * A single MCP server brings dozens of tools, and three of them bring more
 * than the rest of this agent put together. Declaring them all would push
 * every conversation's prompt past the useful and cost real money on every
 * turn, for tools most conversations never touch.
 *
 * Pi already solves this. A tool marked `deferred` is registered and
 * described but not offered to the model, and Pi's built-in `tool_search`
 * finds the ones that fit what the model is doing and loads them for the
 * next request — ranked with BM25 over each tool's name, description and
 * the descriptions inside its argument schema. Loading writes the
 * conversation's `modelTools`, so a tool stays offered on that branch,
 * including after a compaction.
 *
 * This used to be a pair of hand-written tools, `apps_search` and
 * `apps_call`, with ranking that counted how many query words appeared in a
 * tool's text. They are gone. The reason they existed — that deferred tools
 * need the registry rebuilt whenever somebody connects an app — turned out
 * not to be a reason: `Registry.install` replaces an extension in place and
 * publishes at once, so reconnecting is one call. What we lost by keeping
 * them was real: worse ranking than the BM25 sitting in the box, and two
 * different ways for a script to find a tool depending on who wrote it.
 *
 * Scripts get them for free. A deferred tool is still callable by other
 * tools, so code mode's `searchTools()` and `await tools.<name>()` reach
 * every MCP tool without the model being offered any of them.
 */

export type IntegrationContext = {
  /** This account's connected servers, each with its bearer resolved. */
  servers: ConnectedServer[];
};

/**
 * How a server is addressed. The token is a header, never part of the URL.
 *
 * A custom server brings its own headers — it may want something other than
 * a bearer, or several — and they win when present.
 */
function headersFor(server: ConnectedServer): Record<string, string> {
  if (server.headers) return server.headers;
  return server.token ? { authorization: `Bearer ${server.token}` } : {};
}

export const APPS_NAMESPACE: ToolNamespace = {
  name: "apps",
  description: "Tools from the apps this person has connected, such as email or the web.",
  instructions: [
    "Connected apps bring their own tools — often dozens each — so they are",
    "not offered up front. `tool_search` finds the ones that fit what you are",
    "doing and makes them available to call directly.",
    "",
    "Search before you reach for one: the names belong to the providers, and",
    "guessing one wastes a turn.",
  ].join("\n"),
};

/**
 * What a server's tools are called, collectively.
 *
 * A catalogue id is already a readable slug (`gmail`, `firecrawl`). A
 * server somebody added by URL has a UUID for an id, which would put 36
 * characters of noise in front of every one of its tools — noise the model
 * reads and `tool_search` ranks over — so those borrow the server's name
 * instead.
 */
function prefixFor(server: ConnectedServer): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const base = uuid.test(server.id) ? server.name : server.id;
  return (
    base
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "_")
      .replaceAll(/^_+|_+$/g, "")
      .slice(0, 24) || "app"
  );
}

/**
 * `gmail` + `searchThreads` → `gmail_searchThreads`.
 *
 * Namespaced because two servers may both publish a `search`, and the model
 * is offered a flat list of names. Sanitised because a provider's name is
 * its own business and the API accepts only letters, digits, `_` and `-`.
 *
 * A server whose tools already carry its name keeps them as they are:
 * Firecrawl publishes `firecrawl_scrape`, and `firecrawl_firecrawl_scrape`
 * helps nobody.
 */
function toolNameFor(prefix: string, tool: string): string {
  const clean = tool.replaceAll(/[^a-zA-Z0-9_-]/g, "_");
  const named = clean.toLowerCase().startsWith(`${prefix}_`) || clean.toLowerCase() === prefix;
  return (named ? clean : `${prefix}_${clean}`).slice(0, 128);
}

/**
 * One MCP tool, reduced to what can be stored and rebuilt from.
 *
 * The registration itself cannot be: it closes over a live server and its
 * credentials. This is the part worth keeping between runs.
 */
export type ToolSpec = {
  /** The server's id, to find it again among the connected ones. */
  server: string;
  /** The name the server published, which is what gets called. */
  tool: string;
  /** The namespaced name the model sees. */
  name: string;
  description: string;
  parameters: object;
};

/**
 * Ask every connected server what it can do.
 *
 * Concurrently, which matters more than it looks: a handshake and a
 * `tools/list` are two round trips to somebody else's server, and five
 * servers done in turn was four seconds between pressing send and the agent
 * stirring. Done at once it is the slowest one, not the sum.
 *
 * A server that cannot be listed is skipped rather than fatal: one
 * unreachable app should not take the others' tools away.
 */
export async function listMcpTools(servers: ConnectedServer[]): Promise<ToolSpec[]> {
  const perServer = await Promise.all(
    servers.map(async (server): Promise<ToolSpec[]> => {
      const prefix = prefixFor(server);
      let listed: HttpTool[];
      try {
        const native = NATIVE[server.kind];
        listed = native ? native.tools : await listHttpTools(server.url, headersFor(server));
      } catch (error) {
        console.error(`Could not list ${server.name} tools`, error);
        return [];
      }

      return listed.map((tool) => {
        let parameters: object;
        try {
          parameters = JSON.parse(tool.input) as object;
        } catch {
          parameters = { type: "object" };
        }
        return {
          server: server.id,
          tool: tool.name,
          name: toolNameFor(prefix, tool.name),
          description: tool.description
            ? `${tool.description} (${server.name})`
            : `${tool.name}, from ${server.name}.`,
          parameters,
        };
      });
    }),
  );

  return perServer.flat();
}

/**
 * Specs → callable, deferred registrations.
 *
 * Pure, and separate from the listing, so a stored list can be turned back
 * into working tools without going near the network.
 */
export function toRegistrations(
  servers: ConnectedServer[],
  specs: readonly ToolSpec[],
): ToolRegistration[] {
  const byId = new Map(servers.map((server) => [server.id, server]));

  return specs.flatMap((spec) => {
    const server = byId.get(spec.server);
    // A spec for a server that has since been disconnected.
    if (!server) return [];

    return [
      {
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
        // Registered and searchable, never offered until `tool_search`
        // loads it. This is the whole point of the arrangement.
        deferred: true,
        // A call into somebody's email is work in the world, not a read.
        replay: "unsafe",
        execute: async (args: unknown) => {
          const native = NATIVE[server.kind];
          const input = (args ?? {}) as Record<string, unknown>;
          try {
            const result = native
              ? await native.call(server, spec.tool, input)
              : await callHttpTool(server.url, headersFor(server), spec.tool, input);
            return { output: [{ type: "text" as const, text: result }] };
          } catch (error) {
            return {
              output: [
                {
                  type: "text" as const,
                  text: error instanceof Error ? error.message : "The tool failed.",
                },
              ],
              isError: true,
            };
          }
        },
      } as ToolRegistration,
    ];
  });
}

/** List and build in one go, for callers with nothing cached. */
export async function mcpTools(servers: ConnectedServer[]): Promise<ToolRegistration[]> {
  return toRegistrations(servers, await listMcpTools(servers));
}

/**
 * The extension carrying them, plus the line of prompt that says the apps
 * exist. Rebuilt and re-installed whenever the connected servers change.
 */
export function integrationExtension(
  connected: () => ConnectedServer[],
  tools: readonly ToolRegistration[] = [],
) {
  return {
    name: "cloudfarm-apps",
    namespace: APPS_NAMESPACE,
    tools: [...tools],
    sections: [
      {
        key: "apps",
        render: () => {
          const servers = connected();
          if (servers.length === 0) return undefined;

          return [
            "This person has connected some apps, and you can use them:",
            "",
            ...servers.map((server) => `- ${server.name} — ${server.describes}`),
            "",
            "Their tools are not listed here, because each app brings dozens and",
            "most of this conversation will not need any of them. Use `tool_search`",
            "to find the right one when you need it; it loads what it finds, and",
            "you can then call it directly. Search first: the names belong to the",
            "providers, not to you.",
          ].join("\n");
        },
      },
    ],
  };
}
