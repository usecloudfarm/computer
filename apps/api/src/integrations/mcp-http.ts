/**
 * A small Streamable HTTP MCP client, for servers we authenticate with a key.
 *
 * Why not the SDK's client, which this app already uses for OAuth: its
 * connect path probes every capability, including `prompts/list`, and treats
 * a JSON-RPC error from that probe as a transport failure. Firecrawl's server
 * advertises `tools`, `resources`, `logging` and `completions` and does not
 * implement prompts, so it answers `-32601 Method not found` and the whole
 * connection is marked failed — with every tool on it unreachable, though
 * `tools/list` answers perfectly.
 *
 * Three methods is the entire surface we need from a key-authenticated
 * server: initialize, list, call. Speaking them directly is less code than
 * working around a client that asks for more, and it cannot be broken by a
 * server declining something we never wanted.
 *
 * OAuth servers still go through the SDK, where the authorization dance is
 * the hard part and worth a dependency.
 */

const PROTOCOL = "2025-06-18";

export type HttpTool = { name: string; description: string; input: string };

type Rpc = { result?: unknown; error?: { code: number; message: string } };

/**
 * One request/response.
 *
 * Streamable HTTP may answer as plain JSON or as a single SSE frame, so both
 * are read. The session id, when a server issues one, is carried on every
 * subsequent request of the same exchange; stateless servers never send one
 * and never miss it.
 */
async function rpc(
  url: string,
  headers: Record<string, string>,
  body: { method: string; params?: unknown; id?: number },
  session?: string,
): Promise<{ result: unknown; session?: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // Both, because which one comes back is the server's choice.
      accept: "application/json, text/event-stream",
      ...headers,
      ...(session ? { "mcp-session-id": session } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...body }),
  });

  /*
   * The JSON-RPC payload decides, not the HTTP status.
   *
   * Google's Workspace MCP servers answer `tools/list` with **403 and a
   * complete, valid result in the body**. Treating a non-2xx as fatal threw
   * that result away and made Gmail look unreachable while it was working —
   * the agent could see Firecrawl's tools and none of Gmail's.
   *
   * So the body is read first. A payload carrying `error` is an error
   * whatever the status; a payload carrying `result` is a success whatever
   * the status; and only a response with no readable payload falls back to
   * the status for its message.
   */
  const issued = response.headers.get("mcp-session-id") ?? session;
  const text = await response.text();

  let payload: Rpc | null = null;
  try {
    payload = parse(text);
  } catch {
    payload = null;
  }

  if (payload?.error) {
    throw new Error(`${body.method}: ${payload.error.message}`);
  }
  if (payload && "result" in payload) {
    return { result: payload.result, ...(issued ? { session: issued } : {}) };
  }

  const detail = text.slice(0, 400).trim();
  throw new Error(
    detail
      ? `${body.method} answered ${response.status}: ${detail}`
      : `${body.method} answered ${response.status}`,
  );
}

/** Plain JSON, or the `data:` line of an SSE frame. */
function parse(text: string): Rpc {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as Rpc;

  for (const line of trimmed.split("\n")) {
    if (line.startsWith("data:")) return JSON.parse(line.slice(5).trim()) as Rpc;
  }
  throw new Error("The server answered in a format this client does not read.");
}

async function handshake(url: string, headers: Record<string, string>) {
  const { session } = await rpc(url, headers, {
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "cloudfarm", version: "1.0.0" },
    },
  });

  // Required by the spec and ignored by stateless servers. Fire and forget:
  // a notification has no reply to wait for.
  await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
      ...(session ? { "mcp-session-id": session } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  }).catch(() => {});

  return session;
}

export async function listHttpTools(
  url: string,
  headers: Record<string, string>,
): Promise<HttpTool[]> {
  const session = await handshake(url, headers);
  const { result } = await rpc(url, headers, { id: 2, method: "tools/list", params: {} }, session);

  const tools = (result as { tools?: unknown[] } | undefined)?.tools ?? [];
  return tools.map((tool) => {
    const shape = tool as { name?: string; description?: string; inputSchema?: unknown };
    return {
      name: shape.name ?? "tool",
      description: shape.description ?? "",
      input: JSON.stringify(shape.inputSchema ?? {}),
    };
  });
}

export async function callHttpTool(
  url: string,
  headers: Record<string, string>,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const session = await handshake(url, headers);
  const { result } = await rpc(
    url,
    headers,
    { id: 2, method: "tools/call", params: { name, arguments: args } },
    session,
  );

  const shape = result as { content?: unknown[]; isError?: boolean } | undefined;
  const parts = Array.isArray(shape?.content) ? shape.content : [];
  const text = parts
    .map((part) => {
      const block = part as { type?: string; text?: string };
      return block.type === "text" && typeof block.text === "string"
        ? block.text
        : `[${block.type ?? "content"}]`;
    })
    .join("\n")
    .trim();

  if (shape?.isError) throw new Error(text || "The tool reported an error.");
  return text || JSON.stringify(result ?? {}, null, 2);
}
