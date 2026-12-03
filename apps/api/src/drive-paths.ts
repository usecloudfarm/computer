/**
 * Where a path can point, and what it becomes in the bucket.
 *
 * Every account has one home directory in object storage, and `~` is that
 * home. Nothing above it is addressable: a path arrives from the browser or
 * from a model as a string, and the only paths that leave this module are
 * ones that cannot escape their own user's prefix. That is the whole point of
 * keeping it apart from the bucket code — the rule is small enough to read in
 * one sitting and is tested on its own.
 */

/** The four folders every home has. Order is the order the sidebar lists. */
export const DOCUMENTS = "Documents";
export const DOWNLOADS = "Downloads";
export const UPLOADS = "Uploads";
export const AGENTS = ".agents";

export const HOME_FOLDERS = [DOCUMENTS, DOWNLOADS, UPLOADS, AGENTS] as const;

/**
 * The marker that makes an empty folder exist.
 *
 * Object storage has no directories — a folder is a shared prefix, so one
 * with no files in it is indistinguishable from one that was never created.
 * A zero-byte object gives a new, still-empty folder something to be, and is
 * hidden everywhere a listing is produced.
 */
export const KEEP = ".keep";

const MAX_SEGMENT = 255;
const MAX_DEPTH = 32;
const MAX_PATH = 1024;

/**
 * Control characters, which no filename should carry. Matching them is the
 * whole point here, so the rule against doing so is off for this line.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * A path from outside, as a home-relative path — or null if it is not one.
 *
 * Home itself is `""`, which is what makes the home prefix and a folder
 * prefix the same shape downstream. `~`, `~/`, `/` and `` all mean home.
 *
 * Returning null rather than throwing, and rather than repairing, is
 * deliberate: a path with `..` in it is not a path to be cleaned up and
 * honoured, it is a request to leave the home, and the caller should answer
 * 400 rather than guess at what was meant.
 */
export function homePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length > MAX_PATH) return null;

  // `~` is the root the UI shows and the agents are told about, so it is
  // accepted as a prefix rather than treated as a folder named "~".
  let rest = raw.startsWith("~") ? raw.slice(1) : raw;
  if (rest.includes("\\")) return null;

  const segments = rest.split("/").filter((segment) => segment.length > 0);
  if (segments.length > MAX_DEPTH) return null;

  for (const segment of segments) {
    // `.` and `..` are the two that matter; any other all-dots name is
    // refused with them because it is never anything a person typed.
    if (/^\.+$/.test(segment)) return null;
    if (segment.length > MAX_SEGMENT) return null;
    if (CONTROL.test(segment)) return null;
  }

  return segments.join("/");
}

/**
 * One name, as the only segment it is allowed to be.
 *
 * Used where the caller supplies a name rather than a path — a new folder, a
 * rename — so that typing a slash cannot quietly move the thing somewhere
 * else.
 */
export function fileName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  if (!name || name.length > MAX_SEGMENT) return null;
  if (name.includes("/") || name.includes("\\")) return null;
  if (CONTROL.test(name)) return null;
  // `.` and `..` are directories, and `.keep` is the marker that makes an
  // empty folder exist — a file by that name would be deleted as bookkeeping.
  if (/^\.+$/.test(name) || name === KEEP) return null;
  return name;
}

/** `Documents/notes/a.md` → `Documents/notes`. Home's parent is home. */
export function parentOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

/** `Documents/notes/a.md` → `a.md`. Home has no name. */
export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** Every folder from home down to `path`, for a breadcrumb trail. */
export function trailOf(path: string): { name: string; path: string }[] {
  if (!path) return [];
  const segments = path.split("/");
  return segments.map((name, index) => ({ name, path: segments.slice(0, index + 1).join("/") }));
}

/** A home folder is part of the layout, not data: it cannot be moved or removed. */
export function isHomeFolder(path: string): boolean {
  return (HOME_FOLDERS as readonly string[]).includes(path);
}

/** An agent's own scratch directory. */
export function agentScratch(agentId: string): string {
  return `${AGENTS}/${agentId}`;
}
