import { HOME_FOLDERS, KEEP, isHomeFolder, joinPath, nameOf } from "./drive-paths.js";

/**
 * One account's home directory, over an R2 bucket.
 *
 * Every key is `u/<userId>/<path>`, so the user id is a prefix rather than a
 * column to filter on: a listing cannot accidentally reach past its own home
 * because the prefix it was given never permitted it. Paths arriving here
 * have already been through `homePath` — this class trusts that and does the
 * storage, which is why it is not where normalisation lives.
 *
 * Folders are prefixes, with a zero-byte `.keep` for the ones that are empty.
 * See drive-paths.ts.
 */

export type DriveEntry = {
  name: string;
  /** Home-relative, so it can be handed straight back as a path. */
  path: string;
  kind: "folder" | "file";
  /** Zero for a folder: the size of a prefix is not a thing to report. */
  size: number;
  updatedAt: number | null;
  contentType: string | null;
};

/** Names as a file manager orders them: case-blind, and 2 before 10. */
function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

/** One `delete` call takes up to 1000 keys. */
const DELETE_BATCH = 1000;

/** What a recursive move or delete will walk before giving up. */
const MAX_WALK = 10_000;

/**
 * What one account's home may hold.
 *
 * Exported so the browser is told the number rather than keeping its own
 * copy of it: a quota shown in the sidebar that disagrees with the one the
 * upload route enforces is worse than no quota at all.
 */
export const DRIVE_LIMIT = 5 * 1024 * 1024 * 1024;

export class Drive {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly userId: string,
  ) {}

  /** The bucket key for a home-relative path. Home itself has no key. */
  #key(path: string): string {
    return `u/${this.userId}/${path}`;
  }

  /** The prefix everything under a folder shares. Home's is the user's own. */
  #prefix(path: string): string {
    return path ? `${this.#key(path)}/` : `u/${this.userId}/`;
  }

  /**
   * One folder's contents, folders first, then files, each alphabetical.
   *
   * Home always lists the four standard folders whether or not anything has
   * been put in them yet. They are part of the layout — the sidebar links to
   * them and the agents are told they exist — so they are produced here
   * rather than written into the bucket as markers on first sight, which
   * would make listing a read that writes.
   */
  async list(path: string): Promise<DriveEntry[]> {
    const prefix = this.#prefix(path);
    const folders = new Set<string>();
    const files: DriveEntry[] = [];

    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({
        prefix,
        delimiter: "/",
        limit: 1000,
        // `list` leaves the HTTP metadata out unless it is asked for, so
        // without this every file comes back with no content type at all.
        include: ["httpMetadata"],
        ...(cursor ? { cursor } : {}),
      });
      for (const sub of page.delimitedPrefixes) {
        // `…/Documents/` → `Documents`
        folders.add(nameOf(sub.slice(prefix.length, -1)));
      }
      for (const object of page.objects) {
        const name = object.key.slice(prefix.length);
        if (!name || name === KEEP) continue;
        files.push({
          name,
          path: joinPath(path, name),
          kind: "file",
          size: object.size,
          updatedAt: object.uploaded.getTime(),
          contentType: object.httpMetadata?.contentType ?? null,
        });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);

    if (!path) for (const folder of HOME_FOLDERS) folders.add(folder);

    return [
      ...[...folders]
        .map(
          (name) =>
            ({
              name,
              path: joinPath(path, name),
              kind: "folder",
              size: 0,
              updatedAt: null,
              contentType: null,
            }) satisfies DriveEntry,
        )
        .toSorted(byName),
      ...files.toSorted(byName),
    ];
  }

  /** The file at `path`, or null. A folder is not a file and returns null. */
  async read(path: string): Promise<R2ObjectBody | null> {
    if (!path) return null;
    return await this.bucket.get(this.#key(path));
  }

  async head(path: string): Promise<R2Object | null> {
    if (!path) return null;
    return await this.bucket.head(this.#key(path));
  }

  /** Whether anything — a file, or a folder with anything in it — is here. */
  async exists(path: string): Promise<boolean> {
    if (!path) return true;
    if (await this.head(path)) return true;
    return await this.isFolder(path);
  }

  async isFolder(path: string): Promise<boolean> {
    if (!path) return true;
    if (isHomeFolder(path)) return true;
    const page = await this.bucket.list({ prefix: this.#prefix(path), limit: 1 });
    return page.objects.length > 0;
  }

  async write(
    path: string,
    body: ReadableStream | ArrayBuffer | string,
    contentType?: string,
  ): Promise<void> {
    await this.bucket.put(
      this.#key(path),
      body,
      contentType ? { httpMetadata: { contentType } } : {},
    );
  }

  /** A folder exists once its marker does. Writing it twice is harmless. */
  async createFolder(path: string): Promise<void> {
    await this.bucket.put(`${this.#prefix(path)}${KEEP}`, "");
  }

  /**
   * Remove a file, or a folder and everything under it.
   *
   * Both in one call because the caller is answering a Finder gesture, which
   * does not distinguish them either. The walk is capped: a delete that would
   * run past the cap fails rather than half-finishing, so what is left is
   * never a folder that is partly gone.
   */
  async remove(path: string): Promise<{ removed: number } | { error: string }> {
    if (!path) return { error: "Home cannot be deleted." };
    if (isHomeFolder(path))
      return { error: `${path} is part of every home and cannot be deleted.` };

    const keys = await this.#walk(path);
    if (keys === null) return { error: "That folder has too many files to delete at once." };

    const own = this.#key(path);
    if (await this.head(path)) keys.push(own);
    if (keys.length === 0) return { error: "Not found" };

    for (let index = 0; index < keys.length; index += DELETE_BATCH) {
      await this.bucket.delete(keys.slice(index, index + DELETE_BATCH));
    }
    return { removed: keys.length };
  }

  /**
   * Move or rename.
   *
   * R2's binding has no server-side copy, so every object is read and written
   * back. That is fine for the sizes a file manager deals in and wrong for
   * very large ones; the cap on the walk is what keeps a careless drag from
   * becoming an unbounded job.
   */
  async move(from: string, to: string): Promise<{ moved: number } | { error: string }> {
    if (!from) return { error: "Home cannot be moved." };
    if (isHomeFolder(from)) return { error: `${from} is part of every home and cannot be moved.` };
    if (from === to) return { moved: 0 };
    // Dragging a folder into itself would copy forever.
    if (to === from || to.startsWith(`${from}/`)) {
      return { error: "A folder cannot be moved inside itself." };
    }
    if (await this.exists(to)) return { error: `${nameOf(to)} already exists here.` };

    const file = await this.head(from);
    if (file) {
      await this.#copy(from, to);
      await this.bucket.delete(this.#key(from));
      return { moved: 1 };
    }

    const keys = await this.#walk(from);
    if (keys === null) return { error: "That folder has too many files to move at once." };
    if (keys.length === 0) return { error: "Not found" };

    const base = this.#prefix(from).length;
    for (const key of keys) {
      const suffix = key.slice(base);
      await this.#copy(`${from}/${suffix}`, `${to}/${suffix}`);
    }
    for (let index = 0; index < keys.length; index += DELETE_BATCH) {
      await this.bucket.delete(keys.slice(index, index + DELETE_BATCH));
    }
    return { moved: keys.length };
  }

  async #copy(from: string, to: string): Promise<void> {
    const object = await this.bucket.get(this.#key(from));
    if (!object) return;
    await this.bucket.put(this.#key(to), object.body, {
      ...(object.httpMetadata ? { httpMetadata: object.httpMetadata } : {}),
      ...(object.customMetadata ? { customMetadata: object.customMetadata } : {}),
    });
  }

  /** Every key under a folder, or null if there are more than the cap. */
  async #walk(path: string): Promise<string[] | null> {
    const prefix = this.#prefix(path);
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const object of page.objects) keys.push(object.key);
      if (keys.length > MAX_WALK) return null;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }

  /**
   * How much of the home is in use, and in how many files.
   *
   * Counted rather than tracked. A running total kept somewhere would need
   * to be updated by every write, delete and move — including the ones that
   * fail half way — and a quota that drifts from what is actually stored is
   * the kind of bug nobody notices until somebody cannot upload a file they
   * have room for.
   */
  async usage(): Promise<{ bytes: number; files: number }> {
    const prefix = this.#prefix("");
    let bytes = 0;
    let files = 0;
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const object of page.objects) {
        // The markers that make empty folders exist are not files.
        if (object.key.endsWith(`/${KEEP}`)) continue;
        bytes += object.size;
        files += 1;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return { bytes, files };
  }

  /**
   * Whether `size` more bytes will fit, and how much room there is.
   *
   * Asked before a write rather than after, because R2 will happily take the
   * object and there is no way to put it back.
   */
  async room(size: number): Promise<{ ok: true } | { ok: false; free: number }> {
    const { bytes } = await this.usage();
    const free = Math.max(DRIVE_LIMIT - bytes, 0);
    return size <= free ? { ok: true } : { ok: false, free };
  }

  /**
   * A free name in `dir` based on `name`: `report.pdf`, then `report 2.pdf`.
   *
   * Chat uploads need this. Two people sending `screenshot.png` an hour apart
   * should end up with two files, and silently overwriting the first is the
   * one outcome nobody wants.
   */
  async freeName(dir: string, name: string): Promise<string> {
    if (!(await this.exists(joinPath(dir, name)))) return name;

    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";

    for (let n = 2; n < 1000; n++) {
      const candidate = `${stem} ${n}${extension}`;
      if (!(await this.exists(joinPath(dir, candidate)))) return candidate;
    }
    return `${stem} ${Date.now()}${extension}`;
  }
}
