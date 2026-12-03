import { Drive } from "../drive.js";
import { AgentOverlay } from "./agent-overlay.js";
import type { AgentFiles } from "../agent-fs.js";
import { homePath } from "../drive-paths.js";
import type { FileStat, FileSystem, StorageProvider } from "@cloudfarm/computer";
import type { Bindings } from "../env.js";

/**
 * The account's drive, as a Computer filesystem.
 *
 * The shell and the Files page must see the same files. An agent that runs
 * `sed -i` on a document the person then opens in the file manager is only
 * useful if those are the same document — a workspace on separate storage
 * would give the agent a private world that silently diverges from what
 * anybody can see.
 *
 * So this is an adapter, not a second store: every call lands on the same
 * `Drive` the drive routes use, against the same R2 keys, under the same
 * `u/<userId>/` prefix. `Drive` already normalises paths and refuses to
 * climb out of a home, which is what makes a shell safe to point at it.
 */
export class DriveStorage implements StorageProvider {
  readonly id = "cloudfarm-drive";
  readonly description = "The account's own files, in R2";

  /**
   * `root` is the corner of the drive the shell can see.
   *
   * Not a permission boundary — the drive routes already enforce that — but
   * a size one. The sandbox copies every file it can see into wasm memory
   * before each command and copies the changes back after, so what the
   * shell can see is what every `ls` costs. Pointed at the whole drive that
   * is the whole drive, per command; pointed at the agent's own folder it
   * is the handful of files it has been working on.
   */
  constructor(
    private readonly env: Bindings,
    private readonly root = "",
    /**
     * The agent's own files, overlaid at the root when it has any.
     *
     * They live in this object's SQLite rather than on the drive, so a
     * shell cannot see them without this. See `agent-overlay.ts` for what
     * a write to one is allowed to mean.
     */
    private readonly files?: AgentFiles,
  ) {}

  async open(scope: { userId: string; workspaceId: string }): Promise<FileSystem> {
    const drive = new DriveFileSystem(new Drive(this.env.DRIVE, scope.userId), this.root);
    return this.files ? new AgentOverlay(drive, this.files) : drive;
  }
}

/** Guest paths arrive absolute (`/notes.md`); the drive's are home-relative. */
function toDrivePath(path: string): string {
  const home = homePath(path);
  if (home === null) throw new Error(`${path} is not a path in this workspace.`);
  return home;
}

export class DriveFileSystem implements FileSystem {
  constructor(
    private readonly drive: Drive,
    /** Prefix every guest path sits under. Empty means the whole drive. */
    private readonly root = "",
  ) {}

  /** Guest `/notes.md` → drive `.agents/<id>/notes.md`. */
  #within(path: string): string {
    const relative = toDrivePath(path);
    if (!this.root) return relative;
    return relative ? `${this.root}/${relative}` : this.root;
  }

  /** And back, so the shell never sees the prefix it is rooted at. */
  #outside(path: string): string {
    if (!this.root) return path;
    const prefix = `${this.root}/`;
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
  }

  async read(path: string): Promise<Uint8Array> {
    const object = await this.drive.read(this.#within(path));
    if (!object) throw new Error(`${path} does not exist.`);
    return new Uint8Array(await object.arrayBuffer());
  }

  async readText(path: string): Promise<string> {
    const object = await this.drive.read(this.#within(path));
    if (!object) throw new Error(`${path} does not exist.`);
    return await object.text();
  }

  async write(path: string, data: Uint8Array | string): Promise<FileStat> {
    const target = this.#within(path);
    /*
     * `data.slice()`, never `data.buffer`.
     *
     * The bytes handed over here are a view into the sandbox's wasm linear
     * memory, so `.buffer` is the whole heap — megabytes of it — and
     * `.buffer.slice(0)` wrote that instead of the file. `slice()` on the
     * view copies the view's own bytes and nothing else.
     */
    await this.drive.write(
      target,
      typeof data === "string" ? data : (data.slice().buffer as ArrayBuffer),
    );
    const head = await this.drive.head(target);
    return {
      path,
      size: head?.size ?? (typeof data === "string" ? data.length : data.byteLength),
      mtime: head?.uploaded.getTime() ?? Date.now(),
      type: "file",
    };
  }

  /**
   * Everything under a prefix, flattened.
   *
   * The shell wants a walk, not a directory listing — `find`, globbing and
   * tab completion all expect to see nested files without descending by
   * hand. `Drive.list` is delimited, so this recurses.
   */
  async *list(prefix = ""): AsyncIterable<FileStat> {
    const start = prefix ? this.#within(prefix) : this.root;
    const queue = [start];

    while (queue.length > 0) {
      const folder = queue.shift()!;
      for (const entry of await this.drive.list(folder)) {
        if (entry.kind === "folder") {
          queue.push(entry.path);
          yield { path: `/${this.#outside(entry.path)}`, size: 0, mtime: 0, type: "directory" };
          continue;
        }
        yield {
          path: `/${this.#outside(entry.path)}`,
          size: entry.size,
          mtime: entry.updatedAt ?? 0,
          type: "file",
        };
      }
    }
  }

  async stat(path: string): Promise<FileStat | null> {
    const target = this.#within(path);
    const head = await this.drive.head(target);
    if (head) {
      return { path, size: head.size, mtime: head.uploaded.getTime(), type: "file" };
    }
    return (await this.drive.isFolder(target))
      ? { path, size: 0, mtime: 0, type: "directory" }
      : null;
  }

  async remove(path: string): Promise<void> {
    // `Drive.remove` is already recursive for a folder and exact for a file,
    // so the option is accepted and ignored rather than changing behaviour.
    const result = await this.drive.remove(this.#within(path));
    if ("error" in result) throw new Error(result.error);
  }

  async move(from: string, to: string): Promise<void> {
    const result = await this.drive.move(this.#within(from), this.#within(to));
    if ("error" in result) throw new Error(result.error);
  }
}
