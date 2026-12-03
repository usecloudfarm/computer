import { listHttpTools } from "./mcp-http.js";

/**
 * Adding an MCP server by URL.
 *
 * Everything in `catalog.ts` is an entry somebody wrote in code: its name,
 * its address and how it lets you in are all known before anyone connects.
 * Here none of that is known, so it has to be asked for — and the one thing
 * worth asking the *server* rather than the person is whether it wants
 * credentials at all. A good number of MCP servers are open, and making
 * somebody choose an auth method for a server that has no auth is asking a
 * question we can answer ourselves.
 */

const PROTOCOL = "2025-06-18";

/** Long enough for a cold server, short enough not to hang the dialog. */
const TIMEOUT = 10_000;

/**
 * Where a server may not live.
 *
 * This URL is typed by a person and fetched by our server, which is the
 * shape of every SSRF: "fetch this for me" pointed at something only we can
 * reach. A Worker has no private network to speak of, so this is a thin
 * line of defence rather than the only one — but a loopback or link-local
 * address is never a real MCP server, so refusing them costs nothing.
 */
const BLOCKED_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"]);
const BLOCKED_PATTERNS = [
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /\.local$/i,
  /\.internal$/i,
];

export function checkUrl(raw: string): { url: string } | { error: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { error: "That is not a URL. It should look like https://example.com/mcp." };
  }

  if (parsed.protocol !== "https:") {
    return {
      error: "An MCP server has to be https — a token sent over http is a token given away.",
    };
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) || BLOCKED_PATTERNS.some((one) => one.test(host))) {
    return { error: "That address is not reachable from here." };
  }
  return { url: parsed.toString() };
}

type Initialized = {
  status: number;
  challenge: string | null;
  payload: { result?: unknown; error?: { message?: string } } | null;
  text: string;
};

/** Plain JSON, or the `data:` line of an SSE frame. */
function read(text: string): Initialized["payload"] {
  const trimmed = text.trim();
  try {
    if (trimmed.startsWith("{")) return JSON.parse(trimmed) as Initialized["payload"];
    for (const line of trimmed.split("\n")) {
      if (line.startsWith("data:"))
        return JSON.parse(line.slice(5).trim()) as Initialized["payload"];
    }
  } catch {
    return null;
  }
  return null;
}

/** One `initialize`, reported in full — status included, because that is the question. */
async function initialize(url: string, headers: Record<string, string>): Promise<Initialized> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: "cloudfarm", version: "1.0.0" },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });

  const text = await response.text();
  return {
    status: response.status,
    challenge: response.headers.get("www-authenticate"),
    payload: read(text),
    text,
  };
}

export type Probe =
  | { reachable: true; needsAuth: false; name: string; tools: number }
  | { reachable: true; needsAuth: true; name: string | null; oauth: boolean }
  | { reachable: false; error: string };

/** The server's own name for itself, when `initialize` gives one. */
function nameFrom(payload: Initialized["payload"], url: string): string {
  const info = (payload?.result as { serverInfo?: { name?: string } } | undefined)?.serverInfo;
  const given = info?.name?.trim();
  if (given) return given;
  // Otherwise the host, which is what somebody would call it anyway.
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "MCP server";
  }
}

/**
 * Ask the server whether it wants credentials.
 *
 * The answer comes from an unauthenticated `initialize`. A server that
 * answers it is open; one that refuses with 401 or 403 is not. Reading the
 * body rather than trusting the status alone matters here for the same
 * reason it does in `mcp-http.ts`: Google's servers answer with a perfectly
 * good result and a 403 attached, and calling that "authentication
 * required" would be wrong in the one direction that matters — telling
 * somebody to go and find a token for a server that just answered them.
 */
export async function probe(raw: string): Promise<Probe> {
  const checked = checkUrl(raw);
  if ("error" in checked) return { reachable: false, error: checked.error };

  let attempt: Initialized;
  try {
    attempt = await initialize(checked.url, {});
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? "The server did not answer in ten seconds."
        : "Could not reach that server.";
    return { reachable: false, error: message };
  }

  // A result is a result, whatever the status came with it.
  if (attempt.payload && "result" in attempt.payload && attempt.payload.result !== undefined) {
    const name = nameFrom(attempt.payload, checked.url);
    try {
      const tools = await listHttpTools(checked.url, {});
      return { reachable: true, needsAuth: false, name, tools: tools.length };
    } catch {
      /*
       * `initialize` was answered and `tools/list` was not, which in
       * practice means the handshake is open and the tools are not. That
       * is a server wanting credentials, not a broken one.
       */
      return { reachable: true, needsAuth: true, name, oauth: Boolean(attempt.challenge) };
    }
  }

  if (attempt.status === 401 || attempt.status === 403) {
    return {
      reachable: true,
      needsAuth: true,
      name: nameFrom(null, checked.url),
      // RFC 9728: a server that means OAuth says so in the challenge.
      oauth: (attempt.challenge ?? "").toLowerCase().includes("bearer"),
    };
  }

  const detail = attempt.payload?.error?.message ?? attempt.text.slice(0, 160).trim();
  return {
    reachable: false,
    error: detail
      ? `The server answered ${attempt.status}: ${detail}`
      : `The server answered ${attempt.status}.`,
  };
}

/** The headers a saved server sends, whichever way it was set up. */
export function headersFor(
  authKind: "none" | "apiKey" | "headers" | "oauth",
  secret: string,
): Record<string, string> {
  if (authKind === "none") return {};
  if (authKind === "apiKey" || authKind === "oauth") {
    return secret ? { authorization: `Bearer ${secret}` } : {};
  }
  try {
    const parsed = JSON.parse(secret) as Record<string, string>;
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([name, value]) => name.trim() && typeof value === "string")
        .map(([name, value]) => [name.trim().toLowerCase(), value]),
    );
  } catch {
    return {};
  }
}
