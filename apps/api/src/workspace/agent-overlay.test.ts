import { describe, expect, it } from "vitest";
import { AgentOverlay } from "./agent-overlay.js";
import { notePath } from "../agent-fs.js";
import type { AgentFiles } from "../agent-fs.js";
import type { FileStat, FileSystem } from "@cloudfarm/computer";

const DAY = new Date("2026-12-01T09:00:00Z");
const TODAY = `/${notePath(DAY)}`;
const YESTERDAY = `/${notePath(new Date("2026-11-30T09:00:00Z"))}`;

/** The agent's SQLite store, as a map. */
function store(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    read: (path: string) => files.get(path) ?? null,
    write: (path: string, content: string) => files.set(path, content),
    list: () =>
      [...files.entries()].map(([path, content]) => ({
        path,
        bytes: content.length,
        updatedAt: 0,
      })),
  } as unknown as AgentFiles & { files: Map<string, string> };
}

/** A drive that records what reached it, so the split is observable. */
function drive() {
  const written: string[] = [];
  const fs: FileSystem & { written: string[] } = {
    written,
    async read() {
      return new Uint8Array();
    },
    async readText() {
      return "drive";
    },
    async write(path: string) {
      written.push(path);
      return { path, size: 0, mtime: 0, type: "file" } as FileStat;
    },
    async *list() {
      yield { path: "/report.md", size: 1, mtime: 0, type: "file" } as FileStat;
    },
    async stat() {
      return null;
    },
    async remove(path: string) {
      written.push(`rm ${path}`);
    },
    async move() {},
  };
  return fs;
}

const overlay = (sql = store(), disk = drive()) => new AgentOverlay(disk, sql, () => DAY);

describe("the agent's files, through a shell", () => {
  it("reads the soul from the agent's store, not the drive", async () => {
    const sql = store({ "SOUL.md": "I help with code." });

    expect(await overlay(sql).readText("/SOUL.md")).toBe("I help with code.");
  });

  it("leaves everything else to the drive", async () => {
    const disk = drive();
    await overlay(store(), disk).write("/report.md", "x");

    expect(disk.written).toEqual(["/report.md"]);
  });

  it("lets the soul and the memory be rewritten", async () => {
    const sql = store({ "SOUL.md": "old" });
    await overlay(sql).write("/SOUL.md", "new");
    await overlay(sql).write("/MEMORY.md", "learned");

    expect(sql.files.get("SOUL.md")).toBe("new");
    expect(sql.files.get("MEMORY.md")).toBe("learned");
  });

  it("lets today's note be appended to", async () => {
    const sql = store({ [notePath(DAY)]: "# today\n\n- 09:00 started" });

    await overlay(sql).write(TODAY, "# today\n\n- 09:00 started\n- 10:00 finished");

    expect(sql.files.get(notePath(DAY))).toContain("10:00 finished");
  });

  it("refuses a write to today's note that drops what was there", async () => {
    // `>` instead of `>>`. The whole invariant in one case.
    const sql = store({ [notePath(DAY)]: "# today\n\n- 09:00 started" });

    await expect(overlay(sql).write(TODAY, "nothing happened")).rejects.toThrow(/only be added to/);
    expect(sql.files.get(notePath(DAY))).toContain("09:00 started");
  });

  it("refuses any write to a note from a day that has passed", async () => {
    const sql = store({ [notePath(new Date("2026-11-30T09:00:00Z"))]: "- yesterday" });

    await expect(overlay(sql).write(YESTERDAY, "- yesterday\n- more")).rejects.toThrow(
      /day that has passed/,
    );
  });

  it("creates today's note when there is not one yet", async () => {
    const sql = store();

    await overlay(sql).write(TODAY, "# today\n\n- 09:00 first");

    expect(sql.files.get(notePath(DAY))).toContain("first");
  });

  it("refuses to delete the agent's own files", async () => {
    const sql = store({ "SOUL.md": "mine" });

    await expect(overlay(sql).remove("/SOUL.md")).rejects.toThrow(/cannot be deleted/);
    expect(sql.files.get("SOUL.md")).toBe("mine");
  });

  it("still deletes an ordinary file on the drive", async () => {
    const disk = drive();
    await overlay(store(), disk).remove("/report.md");

    expect(disk.written).toEqual(["rm /report.md"]);
  });

  it("refuses to move them, in either direction", async () => {
    await expect(overlay().move("/SOUL.md", "/soul-backup.md")).rejects.toThrow(/cannot be moved/);
    await expect(overlay().move("/report.md", "/MEMORY.md")).rejects.toThrow(/cannot be moved/);
  });

  it("lists the agent's files alongside the drive's", async () => {
    const sql = store({ "SOUL.md": "a", "MEMORY.md": "b" });

    const seen: string[] = [];
    for await (const entry of overlay(sql).list()) seen.push(entry.path);

    expect(seen).toContain("/SOUL.md");
    expect(seen).toContain("/MEMORY.md");
    expect(seen).toContain("/report.md");
  });

  it("reports a missing soul as missing rather than as empty", async () => {
    await expect(overlay().readText("/SOUL.md")).rejects.toThrow(/does not exist/);
  });
});
