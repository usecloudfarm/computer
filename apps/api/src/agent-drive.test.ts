import { describe, expect, it } from "vitest";
import { driveTools } from "./agent-drive.js";
import { notePath } from "./agent-fs.js";
import type { AgentFiles } from "./agent-fs.js";
import type { Drive } from "./drive.js";

/** The agent's SQLite store, as a map. */
function store(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    read: (path: string) => files.get(path) ?? null,
    write: (path: string, content: string) => files.set(path, content),
    list: () => [...files.entries()].map(([path, c]) => ({ path, bytes: c.length, updatedAt: 0 })),
  } as unknown as AgentFiles & { files: Map<string, string> };
}

/** Just enough `Drive` for the filesystem adapter. */
function drive(initial: Record<string, string> = {}) {
  const objects = new Map(Object.entries(initial));
  return {
    objects,
    async read(path: string) {
      const found = objects.get(path);
      if (found === undefined) return null;
      return {
        size: found.length,
        async text() {
          return found;
        },
        async arrayBuffer() {
          return new TextEncoder().encode(found).buffer;
        },
      };
    },
    async write(path: string, body: ArrayBuffer | string) {
      objects.set(path, typeof body === "string" ? body : new TextDecoder().decode(body));
    },
    async head(path: string) {
      const found = objects.get(path);
      return found === undefined ? null : { size: found.length, uploaded: new Date(0) };
    },
  } as unknown as Drive & { objects: Map<string, string> };
}

type Outcome = { output: { text: string }[]; isError?: boolean };

/**
 * Call a tool the way the Harness would.
 *
 * Loosely typed on purpose: these four tools have four different parameter
 * schemas, so the union of their `execute` signatures has no call shape in
 * common and the test would otherwise need one helper each.
 */
const run = async (tool: { execute: unknown }, args: unknown): Promise<Outcome> => {
  const execute = tool.execute as (input: unknown, ...rest: unknown[]) => Promise<Outcome>;
  return await execute(args, {}, {});
};

function tools(disk = drive(), sql = store()) {
  const list = driveTools(
    () => disk,
    () => null,
    () => sql,
  );
  const by = (name: string) => list.find((tool) => tool.name === name)!;
  return { write: by("write"), edit: by("edit"), read: by("read_file"), disk, sql };
}

describe("write", () => {
  it("writes to the drive", async () => {
    const t = tools();
    const result = await run(t.write, { path: "Documents/report.md", content: "hello" });

    expect(result.isError).toBeUndefined();
    expect(t.disk.objects.get("Documents/report.md")).toBe("hello");
  });

  it("writes the agent's own files to its own store, not the drive", async () => {
    const t = tools();
    await run(t.write, { path: "MEMORY.md", content: "learned a thing" });

    expect(t.sql.files.get("MEMORY.md")).toBe("learned a thing");
    expect(t.disk.objects.size).toBe(0);
  });

  it("obeys the note rules rather than restating them", async () => {
    // The same refusal the shell gets: one set of rules, in the overlay.
    const sql = store({ [notePath(new Date("2020-01-01"))]: "- long ago" });
    const t = tools(drive(), sql);

    const result = await run(t.write, {
      path: notePath(new Date("2020-01-01")),
      content: "rewritten",
    });

    expect(result.isError).toBe(true);
    expect(result.output[0]?.text).toMatch(/day that has passed/);
  });
});

describe("edit", () => {
  it("replaces exact text and leaves the rest alone", async () => {
    const t = tools(drive({ "Documents/a.md": "# Title\n\nold line\n\nkeep me\n" }));

    await run(t.edit, {
      path: "Documents/a.md",
      edits: [{ oldText: "old line", newText: "new line" }],
    });

    expect(t.disk.objects.get("Documents/a.md")).toBe("# Title\n\nnew line\n\nkeep me\n");
  });

  it("applies several edits in order", async () => {
    const t = tools(drive({ "Documents/a.md": "one two three" }));

    await run(t.edit, {
      path: "Documents/a.md",
      edits: [
        { oldText: "one", newText: "1" },
        { oldText: "three", newText: "3" },
      ],
    });

    expect(t.disk.objects.get("Documents/a.md")).toBe("1 two 3");
  });

  it("refuses text that appears more than once, and says how many", async () => {
    const t = tools(drive({ "Documents/a.md": "x\nx\n" }));

    const result = await run(t.edit, {
      path: "Documents/a.md",
      edits: [{ oldText: "x", newText: "y" }],
    });

    expect(result.isError).toBe(true);
    expect(result.output[0]?.text).toMatch(/matched 2 places/);
    expect(t.disk.objects.get("Documents/a.md")).toBe("x\nx\n");
  });

  it("writes nothing when a later edit does not match", async () => {
    // Half an edit is worse than none: the model cannot tell what landed.
    const t = tools(drive({ "Documents/a.md": "keep this" }));

    const result = await run(t.edit, {
      path: "Documents/a.md",
      edits: [
        { oldText: "keep", newText: "kept" },
        { oldText: "absent", newText: "x" },
      ],
    });

    expect(result.isError).toBe(true);
    expect(t.disk.objects.get("Documents/a.md")).toBe("keep this");
  });

  it("can edit the agent's own memory", async () => {
    const sql = store({ "MEMORY.md": "- likes tea\n- dislikes tea\n" });
    const t = tools(drive(), sql);

    await run(t.edit, {
      path: "MEMORY.md",
      edits: [{ oldText: "- dislikes tea\n", newText: "" }],
    });

    expect(t.sql.files.get("MEMORY.md")).toBe("- likes tea\n");
  });

  it("says so when the file is not there", async () => {
    const t = tools();
    const result = await run(t.edit, {
      path: "Documents/missing.md",
      edits: [{ oldText: "a", newText: "b" }],
    });

    expect(result.isError).toBe(true);
    expect(result.output[0]?.text).toMatch(/does not exist/);
  });
});

describe("read_file windows", () => {
  const body = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");

  it("returns the whole file when no window is asked for", async () => {
    const t = tools(drive({ "Documents/a.md": body }));
    const result = await run(t.read, { path: "Documents/a.md" });

    expect(result.output[0]?.text).toBe(body);
  });

  it("returns the asked-for lines, and says which of how many", async () => {
    const t = tools(drive({ "Documents/a.md": body }));
    const result = await run(t.read, { path: "Documents/a.md", offset: 3, limit: 2 });

    expect(result.output[0]?.text).toContain("lines 3-4 of 10");
    expect(result.output[0]?.text).toContain("line 3\nline 4");
    expect(result.output[0]?.text).not.toContain("line 5");
  });

  it("windows the agent's own files too", async () => {
    const t = tools(drive(), store({ "MEMORY.md": body }));
    const result = await run(t.read, { path: "MEMORY.md", offset: 9 });

    expect(result.output[0]?.text).toContain("lines 9-10 of 10");
  });
});
