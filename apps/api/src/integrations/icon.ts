/**
 * A custom server's icon, kept so it is ours to serve.
 *
 * A server somebody added by URL has no icon but the favicon its own domain
 * publishes, and asking the browser for that on every render means a
 * request to someone else's site each time the Apps page is drawn —
 * slow when they are far away, slower when they are down, and a blank
 * square until it resolves.
 *
 * So it is fetched once, when the server is connected, and stored. It lands
 * outside `u/<userId>/`, the prefix everything user-facing lives under, so
 * it is invisible to the drive listing, the Files page and the storage
 * meter: this is our asset, not their file.
 */

/** Big enough for any real favicon, small enough that nothing else fits. */
const MAX_BYTES = 256 * 1024;

const ALLOWED = new Set([
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

const TIMEOUT = 6000;

/** Where a site's icon might be, in the order worth trying. */
export function iconCandidates(serverUrl: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(serverUrl);
  } catch {
    return [];
  }

  const found = [`${parsed.origin}/favicon.ico`];
  const labels = parsed.hostname.split(".");
  /*
   * An MCP server usually lives at `mcp.<brand>.com` while the picture is
   * on `<brand>.com`. Dropping the first label is wrong for an
   * `example.co.uk`, and wrong harmlessly — a miss just means no icon.
   */
  if (labels.length > 2) {
    found.push(`${parsed.protocol}//${labels.slice(1).join(".")}/favicon.ico`);
  }
  return found;
}

export type Icon = { bytes: Uint8Array; contentType: string };

/**
 * Fetch the first candidate that answers with an image.
 *
 * Everything about this is best-effort: a server with no favicon, a 404, an
 * HTML error page served as 200, a timeout — all of them mean "no icon",
 * and the UI already knows how to draw that.
 */
export async function fetchIcon(serverUrl: string): Promise<Icon | null> {
  for (const candidate of iconCandidates(serverUrl)) {
    try {
      const response = await fetch(candidate, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!response.ok) continue;

      // Charset and the rest are not ours to keep; the type is.
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
      if (!ALLOWED.has(contentType)) continue;

      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > MAX_BYTES) continue;

      const bytes = new Uint8Array(await response.arrayBuffer());
      // Checked again: a server may not have declared a length, or lied.
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) continue;

      return { bytes, contentType };
    } catch {
      // Unreachable, too slow, or not a URL. Try the next.
      continue;
    }
  }
  return null;
}

/** Where an icon lives. Deliberately outside the `u/` the drive owns. */
export function iconKey(serverId: string): string {
  return `icons/servers/${serverId}`;
}
