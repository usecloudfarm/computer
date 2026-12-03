/**
 * Short-lived tickets for the agent socket.
 *
 * The session cookie is first-party to the web app, so it is not sent on a
 * WebSocket opened straight to the Worker — and a socket cannot carry an
 * Authorization header either. So the browser asks an authenticated endpoint
 * for a ticket, and spends it within the minute on the socket it opens.
 *
 * The ticket says which chat, for whom, until when, signed with HMAC so the
 * Worker can check it without a lookup.
 */

const encoder = new TextEncoder();

/** Long enough to open a socket, short enough that a leaked URL is stale. */
const TTL_MS = 60_000;

async function signer(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`${secret}:agent-socket`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value: string) {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.codePointAt(0)!);
}

export async function mintTicket(secret: string, chatId: string, userId: string) {
  const payload = `${chatId}.${userId}.${Date.now() + TTL_MS}`;
  const signature = await crypto.subtle.sign("HMAC", await signer(secret), encoder.encode(payload));
  return `${toBase64Url(encoder.encode(payload))}.${toBase64Url(signature)}`;
}

/** The chat the ticket is good for, or null if it is not good for anything. */
export async function readTicket(
  secret: string,
  ticket: string,
): Promise<{ chatId: string; userId: string } | null> {
  const [body, signature] = ticket.split(".");
  if (!body || !signature) return null;

  const payload = new TextDecoder().decode(fromBase64Url(body));
  const valid = await crypto.subtle.verify(
    "HMAC",
    await signer(secret),
    fromBase64Url(signature),
    encoder.encode(payload),
  );
  if (!valid) return null;

  const [chatId, userId, expiry] = payload.split(".");
  if (!chatId || !userId || !expiry) return null;
  if (Number(expiry) < Date.now()) return null;

  return { chatId, userId };
}
