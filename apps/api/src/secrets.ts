/**
 * Sealing provider API keys.
 *
 * AES-GCM with a key derived from one Worker secret. The point is that a
 * leaked copy of the database is not a leaked set of API keys: the rows are
 * useless without `CREDENTIALS_SECRET`, which lives in Cloudflare's secret
 * store rather than beside the data.
 *
 * Not a substitute for a KMS — the secret is one value for every row and
 * rotating it means re-sealing everything. It is the right size for an app
 * that holds its users' keys and has no key-management service yet.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function keyFrom(secret: string) {
  // SHA-256 of the secret, so any length of secret yields the 256 bits
  // AES-GCM wants, rather than failing on a short one.
  const material = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

function toBase64(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCodePoint(byte);
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.codePointAt(0)!);
}

export type Sealed = { ciphertext: string; iv: string };

export async function seal(secret: string, plaintext: string): Promise<Sealed> {
  // A fresh IV per seal. Reusing one across messages is the classic way to
  // make GCM worthless.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(secret);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  return { ciphertext: toBase64(sealed), iv: toBase64(iv) };
}

export async function unseal(secret: string, { ciphertext, iv }: Sealed): Promise<string> {
  const key = await keyFrom(secret);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) },
    key,
    fromBase64(ciphertext),
  );
  return decoder.decode(plaintext);
}

/** All the UI is ever given: enough to recognise a key, not to use it. */
export function hintFor(plaintext: string) {
  return plaintext.trim().slice(-4);
}
