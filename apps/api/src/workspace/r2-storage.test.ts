import { describe, expect, it } from "vitest";
import { DriveStorage } from "./r2-storage.js";

/**
 * A stand-in for the R2 bucket, holding bytes by key.
 *
 * The real `Drive` is exercised by its own tests; what matters here is that
 * a rooted filesystem puts a guest path under its prefix and takes it off
 * again, so the shell never sees the corner of the drive it sits in.
 */
function bucket(seed: Record<string, string> = {}) {
  const objects = new Map<string, Uint8Array>(
    Object.entries(seed).map(([key, value]) => [key, new TextEncoder().encode(value)]),
  );
  return {
    objects,
    async put(key: string, body: ArrayBuffer | string) {
      objects.set(
        key,
        typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body),
      );
    },
    async head(key: string) {
      const found = objects.get(key);
      return found ? { size: found.byteLength, uploaded: new Date(0) } : null;
    },
    async get(key: string) {
      const found = objects.get(key);
      if (!found) return null;
      return {
        size: found.byteLength,
        async text() {
          return new TextDecoder().decode(found);
        },
        async arrayBuffer() {
          return found.buffer.slice(0) as ArrayBuffer;
        },
      };
    },
    async list({ prefix }: { prefix: string }) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix));
      return {
        objects: keys.map((key) => ({
          key,
          size: objects.get(key)!.byteLength,
          uploaded: new Date(0),
          httpMetadata: {},
        })),
        delimitedPrefixes: [],
        truncated: false,
      };
    },
    async delete() {},
  };
}

describe("a rooted drive filesystem", () => {
  it("writes a guest path under its root", async () => {
    const r2 = bucket();
    const fs = await new DriveStorage({ DRIVE: r2 } as never, ".agents/a1").open({
      userId: "u1",
      workspaceId: "w",
    });

    await fs.write("/notes.md", "hello");

    // The shell said `/notes.md`; the drive got the agent's own folder.
    expect([...r2.objects.keys()]).toEqual(["u/u1/.agents/a1/notes.md"]);
  });

  it("reads it back at the path the shell used", async () => {
    const r2 = bucket();
    const fs = await new DriveStorage({ DRIVE: r2 } as never, ".agents/a1").open({
      userId: "u1",
      workspaceId: "w",
    });

    await fs.write("/notes.md", "hello");

    expect(await fs.readText("/notes.md")).toBe("hello");
  });

  it("writes only the bytes it was given, not the buffer behind them", async () => {
    /*
     * The sandbox hands over a view into its wasm memory: a small file
     * inside a very large buffer, at a non-zero offset. Writing
     * `data.buffer` wrote the whole heap, which is why nothing a shell
     * command produced ever reached the drive.
     */
    const heap = new Uint8Array(4096);
    heap.set([104, 101, 108, 108, 111], 1000);
    const view = heap.subarray(1000, 1005);

    const r2 = bucket();
    const fs = await new DriveStorage({ DRIVE: r2 } as never).open({
      userId: "u1",
      workspaceId: "w",
    });
    await fs.write("/greeting.txt", view);

    const stored = r2.objects.get("u/u1/greeting.txt")!;
    expect(stored.byteLength).toBe(5);
    expect(new TextDecoder().decode(stored)).toBe("hello");
  });

  it("lists the root the way the sandbox asks for it", async () => {
    /*
     * The sandbox calls `fs.list("/")`, not `fs.list()`. Those took
     * different branches: a leading slash looked like a path to resolve
     * *under* the root rather than the root itself, so a rooted filesystem
     * listed nothing and the shell saw an empty folder wherever it was
     * pointed.
     */
    const r2 = bucket({ "u/u1/Documents/notes.md": "a", "u/u1/Documents/people.csv": "b" });
    const fs = await new DriveStorage({ DRIVE: r2 } as never, "Documents").open({
      userId: "u1",
      workspaceId: "w",
    });

    const seen: string[] = [];
    for await (const entry of fs.list("/")) seen.push(entry.path);

    expect(seen.toSorted()).toEqual(["/notes.md", "/people.csv"]);
  });

  it("hides the root when listing, so the shell never sees its own prefix", async () => {
    const r2 = bucket();
    const fs = await new DriveStorage({ DRIVE: r2 } as never, ".agents/a1").open({
      userId: "u1",
      workspaceId: "w",
    });
    await fs.write("/one.txt", "1");
    await fs.write("/two.txt", "2");

    const seen: string[] = [];
    for await (const entry of fs.list()) seen.push(entry.path);

    expect(seen.toSorted()).toEqual(["/one.txt", "/two.txt"]);
  });

  it("does not show another agent's files", async () => {
    const r2 = bucket();
    const mine = await new DriveStorage({ DRIVE: r2 } as never, ".agents/a1").open({
      userId: "u1",
      workspaceId: "w",
    });
    const theirs = await new DriveStorage({ DRIVE: r2 } as never, ".agents/a2").open({
      userId: "u1",
      workspaceId: "w",
    });
    await theirs.write("/secret.txt", "theirs");

    const seen: string[] = [];
    for await (const entry of mine.list()) seen.push(entry.path);

    // The point of the root: what the shell can see is what each command
    // costs, and one agent's workbench is not another's.
    expect(seen).toEqual([]);
  });

  it("an unrooted filesystem still sees the whole drive", async () => {
    const r2 = bucket();
    const fs = await new DriveStorage({ DRIVE: r2 } as never).open({
      userId: "u1",
      workspaceId: "w",
    });

    await fs.write("/Documents/report.md", "x");

    expect([...r2.objects.keys()]).toEqual(["u/u1/Documents/report.md"]);
  });
});
