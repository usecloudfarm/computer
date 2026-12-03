import { isKnownPath, isNote, notePath } from "../agent-fs.js";
import type { AgentFiles } from "../agent-fs.js";
import type { FileStat, FileSystem } from "@cloudfarm/computer";

/**
 * The agent's own files, laid over the drive so bash can reach them.
 *
 * `SOUL.md`, `MEMORY.md` and the dated notes live in the Durable Object's
 * SQLite, not on the drive — they belong to one conversation and travel
 * with it. That is the right place for them and it is also invisible to a
 * shell, which is why they used to need four tools of their own.
 *
 * So they are overlaid: the shell sees `/SOUL.md`, `/MEMORY.md` and
 * `/notes/…` beside whatever folder of the drive it is working in, reads
 * and writes them like any other file, and this class is what decides what
 * a write means.
 *
 * **The rules are here because there is nowhere else to put them.** There
 * are no permissions inside the sandbox: a command can `rm /SOUL.md` and
 * the shell will say it worked. Enforcement happens when the host writes
 * changes back, which is this. The invariants are the ones the old tools
 * carried in their descriptions, where only a model could read them:
 *
 *   - the soul and the memory can be rewritten;
 *   - today's note can only be appended to;
 *   - an older note cannot be changed at all, because it is a record of
 *     what happened on a day that has passed;
 *   - none of them can be deleted.
 */

/** Guest paths for the agent's own files, which never touch the drive. */
function isAgentPath(path: string): boolean {
  return isKnownPath(path.replace(/^\//, ""));
}

function withoutSlash(path: string): string {
  return path.replace(/^\//, "");
}

export class AgentOverlay implements FileSystem {
  constructor(
    private readonly drive: FileSystem,
    private readonly files: AgentFiles,
    /** Injected so a test can fix the day, and so "today" is the host's. */
    private readonly now: () => Date = () => new Date(),
  ) {}

  async read(path: string): Promise<Uint8Array> {
    if (!isAgentPath(path)) return await this.drive.read(path);
    return new TextEncoder().encode(await this.readText(path));
  }

  async readText(path: string): Promise<string> {
    if (!isAgentPath(path)) return await this.drive.readText(path);
    const found = this.files.read(withoutSlash(path));
    if (found === null) throw new Error(`${path} does not exist.`);
    return found;
  }

  async write(path: string, data: Uint8Array | string): Promise<FileStat> {
    if (!isAgentPath(path)) return await this.drive.write(path, data);

    const clean = withoutSlash(path);
    const content = typeof data === "string" ? data : new TextDecoder().decode(data);
    const existing = this.files.read(clean);

    if (isNote(clean)) {
      const today = notePath(this.now());
      if (clean !== today) {
        throw new Error(
          `${path} is a record of a day that has passed and cannot be changed. Today's note is /${today}.`,
        );
      }
      /*
       * Append only, checked by what the new content starts with. The
       * shell has no way to express "append" — `>>` just hands us the
       * whole file — so the test is whether history survived.
       */
      if (existing !== null && !content.startsWith(existing)) {
        throw new Error(
          `${path} can only be added to. Keep what is already in it and append below.`,
        );
      }
    }

    this.files.write(clean, content);
    return {
      path,
      size: new TextEncoder().encode(content).byteLength,
      mtime: this.now().getTime(),
      type: "file",
    };
  }

  async *list(prefix = ""): AsyncIterable<FileStat> {
    // The agent's own files first, so they are the same handful at the top
    // of every listing wherever the shell happens to be rooted.
    for (const entry of this.files.list()) {
      const path = `/${entry.path}`;
      if (prefix && !path.startsWith(prefix)) continue;
      yield { path, size: entry.bytes, mtime: entry.updatedAt, type: "file" };
    }
    for await (const entry of this.drive.list(prefix)) yield entry;
  }

  async stat(path: string): Promise<FileStat | null> {
    if (!isAgentPath(path)) return await this.drive.stat(path);
    const found = this.files.read(withoutSlash(path));
    if (found === null) return null;
    return {
      path,
      size: new TextEncoder().encode(found).byteLength,
      mtime: this.now().getTime(),
      type: "file",
    };
  }

  async remove(path: string): Promise<void> {
    if (!isAgentPath(path)) return await this.drive.remove(path);
    throw new Error(`${path} is part of who you are and cannot be deleted.`);
  }

  async move(from: string, to: string): Promise<void> {
    if (isAgentPath(from) || isAgentPath(to)) {
      throw new Error("Your soul, memory and notes cannot be moved.");
    }
    return await this.drive.move(from, to);
  }
}
