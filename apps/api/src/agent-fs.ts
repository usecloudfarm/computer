/**
 * The agent's own small filesystem.
 *
 * It lives in the Durable Object's SQLite, beside Pi's transcript tables,
 * because it belongs to exactly one conversation and should travel with it:
 * the agent that wrote a note is the only one that will ever read it. D1 is
 * the opposite — one database for every user — so a per-agent filesystem
 * there would need a tenant column on every query and would wake nothing
 * useful when the object is asleep.
 *
 * Tables are prefixed `agent_` so they cannot collide with Pi's `pi_` ones.
 */

export type FileEntry = { path: string; bytes: number; updatedAt: number };

export const SOUL = "SOUL.md";
export const MEMORY = "MEMORY.md";

/** Notes are dated by the clock, never by the model. */
export function notePath(at = new Date()) {
  return `notes/${at.toISOString().slice(0, 10)}.md`;
}

export function isNote(path: string) {
  return /^notes\/\d{4}-\d{2}-\d{2}\.md$/.test(path);
}

/** What the agent is allowed to name. Anything else is not a file it has. */
export function isKnownPath(path: string) {
  return path === SOUL || path === MEMORY || isNote(path);
}

export class AgentFiles {
  constructor(private readonly sql: SqlStorage) {
    // Synchronous, which is what lets a prompt section read SOUL.md while it
    // renders rather than having to cache it somewhere else.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_files (
        path TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
  }

  read(path: string): string | null {
    const [row] = this.sql
      .exec<{ content: string }>("SELECT content FROM agent_files WHERE path = ?", path)
      .toArray();
    return row?.content ?? null;
  }

  write(path: string, content: string) {
    this.sql.exec(
      `INSERT INTO agent_files (path, content, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
      path,
      content,
      Date.now(),
    );
  }

  /** Only writes when the file is absent, so a restart cannot wipe a soul. */
  seed(path: string, content: string) {
    if (this.read(path) === null) this.write(path, content);
  }

  list(): FileEntry[] {
    return this.sql
      .exec<{
        path: string;
        bytes: number;
        updated_at: number;
      }>("SELECT path, length(content) AS bytes, updated_at FROM agent_files ORDER BY path")
      .toArray()
      .map((row) => ({ path: row.path, bytes: row.bytes, updatedAt: row.updated_at }));
  }

  /**
   * Append to today's note, creating it if this is the first entry.
   *
   * The agent cannot choose the file or rewrite what is in it. A log it could
   * edit is not a log — it is a draft that happens to have dates in it.
   */
  appendNote(text: string, at = new Date()): string {
    const path = notePath(at);
    const existing = this.read(path);
    const stamp = at.toISOString().slice(11, 16);
    const line = `- ${stamp} ${text.trim()}`;
    this.write(path, existing ? `${existing}\n${line}` : `# ${path.slice(6, 16)}\n\n${line}`);
    return path;
  }
}

/** What a new agent starts with. The placeholder is deliberate: see `soul`. */
export function defaultSoul(name: string) {
  return [`# ${name}`, "", "This agent's purpose has not been written yet."].join("\n");
}

export function defaultMemory(name: string) {
  return [`# ${name} — memory`, "", "Nothing learned yet."].join("\n");
}

export function soulIsUnwritten(soul: string | null) {
  return soul === null || soul.includes("has not been written yet");
}
