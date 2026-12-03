import type { ConnectedServer } from "./store.js";

/**
 * Integrations this app implements itself, rather than reaching over MCP.
 *
 * We started by pointing at providers' hosted MCP servers, and for Google
 * that was a mistake: theirs need a second service enabled beyond the API
 * itself, reject OAuth clients not flagged as AI agents, answer with HTTP
 * 403 and a valid body, and hide every write behind a form-elicitation round
 * trip an unattended agent cannot complete. The REST APIs underneath have
 * none of those properties and are already enabled for anyone who finished
 * consent.
 *
 * So a native provider is simply a list of tools and a function that runs
 * one. Nothing above this layer knows which integrations are native: the
 * agent searches and calls the same way either way, and `ConnectedServer.kind`
 * is all that picks between them.
 *
 * Adding one is adding an entry to `NATIVE` below.
 */

export type NativeTool = {
  name: string;
  description: string;
  /** JSON Schema, already serialised — it goes into a prompt as text. */
  input: string;
};

export type NativeProvider = {
  tools: NativeTool[];
  call(server: ConnectedServer, name: string, args: Record<string, unknown>): Promise<string>;
};

/** Build a JSON Schema object without writing the boilerplate eight times. */
export function schema(properties: Record<string, unknown>, required: string[] = []): string {
  return JSON.stringify({ type: "object", properties, required });
}

/**
 * A string field.
 *
 * A function declaration rather than a `const` arrow on purpose: the
 * providers call this while building their tool lists at module scope, and
 * a `const` would still be in its temporal dead zone at that moment if this
 * module were pulled in part-way through its own evaluation.
 */
export function str(description: string) {
  return { type: "string", description };
}

const MAX_TEXT = 4000;

export function truncate(text: string, limit = MAX_TEXT): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…[truncated]` : text;
}

type GoogleError = { error?: { message?: string } };

/**
 * One call to a Google REST API, with the account's bearer token.
 *
 * Shared by Gmail and Calendar because both fail the same way and both
 * deserve the same treatment: Google's error bodies name the missing API,
 * the missing scope or the expired grant, and that sentence is the only part
 * worth passing on — an agent repeating "answered 403" helps nobody.
 */
export async function googleApi(
  server: ConnectedServer,
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<unknown> {
  const response = await fetch(url, {
    method: init?.method ?? "GET",
    headers: {
      authorization: `Bearer ${server.token}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
    },
    ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
  });

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const said = (payload as GoogleError)?.error?.message;
    throw new Error(said ?? `${new URL(url).hostname} answered ${response.status}`);
  }
  return payload;
}
