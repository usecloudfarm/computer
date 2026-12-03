import { beforeEach, describe, expect, it } from "vitest";
import { Drive, DRIVE_LIMIT } from "./drive.js";
import { KEEP } from "./drive-paths.js";

/**
 * An R2 bucket in a Map.
 *
 * Only the five calls the Drive makes, and the one piece of R2 behaviour the
 * Drive's correctness turns on: `list` with a delimiter returns the objects
 * directly under the prefix separately from the prefixes below it. Getting
 * that wrong is how a file manager starts showing folders as files.
 */
type Stored = { body: string; contentType?: string; uploaded: Date };

function row(key: string, found: Stored) {
  return {
    key,
    size: found.body.length,
    uploaded: found.uploaded,
    httpMetadata: found.contentType ? { contentType: found.contentType } : undefined,
    customMetadata: undefined,
    writeHttpMetadata: () => {},
  };
}

async function streamToText(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "getReader" in value) {
    const reader = (value as ReadableStream<Uint8Array>).getReader();
    let out = "";
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(chunk);
    }
    return out;
  }
  return String(value);
}

function fakeBucket() {
  const objects = new Map<string, Stored>();

  const bucket = {
    objects,
    async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      const body =
        typeof value === "string" ? value : value === null ? "" : await streamToText(value);
      objects.set(key, {
        body,
        ...(options?.httpMetadata?.contentType
          ? { contentType: options.httpMetadata.contentType }
          : {}),
        uploaded: new Date("2026-01-01T00:00:00Z"),
      });
      return {};
    },
    async head(key: string) {
      const found = objects.get(key);
      return found ? row(key, found) : null;
    },
    async get(key: string) {
      const found = objects.get(key);
      if (!found) return null;
      return { ...row(key, found), body: found.body, text: async () => found.body };
    },
    async delete(key: string | string[]) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list(options: { prefix: string; delimiter?: string; limit?: number }) {
      const under = [...objects.keys()].filter((key) => key.startsWith(options.prefix)).toSorted();
      if (!options.delimiter) {
        return {
          objects: under.map((key) => row(key, objects.get(key)!)),
          delimitedPrefixes: [],
          truncated: false as const,
        };
      }

      const direct: string[] = [];
      const prefixes = new Set<string>();
      for (const key of under) {
        const rest = key.slice(options.prefix.length);
        const cut = rest.indexOf(options.delimiter);
        if (cut === -1) direct.push(key);
        else prefixes.add(`${options.prefix}${rest.slice(0, cut + 1)}`);
      }
      return {
        objects: direct.map((key) => row(key, objects.get(key)!)),
        delimitedPrefixes: [...prefixes].toSorted(),
        truncated: false as const,
      };
    },
  };

  return bucket;
}

const USER = "user-1";

function setup() {
  const bucket = fakeBucket();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { bucket, fs: new Drive(bucket as unknown as R2Bucket, USER) };
}

describe("list", () => {
  let bucket: ReturnType<typeof fakeBucket>;
  let fs: Drive;

  beforeEach(() => {
    ({ bucket, fs } = setup());
  });

  it("shows the standard folders in an empty home", async () => {
    const entries = await fs.list("");
    expect(entries.map((entry) => entry.name)).toEqual([
      ".agents",
      "Documents",
      "Downloads",
      "Uploads",
    ]);
    expect(entries.every((entry) => entry.kind === "folder")).toBe(true);
    // Listing must not write: an empty home stays empty in the bucket.
    expect(bucket.objects.size).toBe(0);
  });

  it("separates folders from files, folders first and each sorted", async () => {
    await fs.write("Documents/b.md", "b");
    await fs.write("Documents/a.md", "a");
    await fs.write("Documents/notes/deep.md", "deep");
    await fs.createFolder("Documents/empty");

    const entries = await fs.list("Documents");
    expect(entries.map((entry) => `${entry.kind}:${entry.name}`)).toEqual([
      "folder:empty",
      "folder:notes",
      "file:a.md",
      "file:b.md",
    ]);
  });

  it("hands back paths that can be used as paths, with sizes and types", async () => {
    await fs.write("Documents/a.md", "hello", "text/markdown");
    const [entry] = await fs.list("Documents");
    expect(entry).toMatchObject({
      name: "a.md",
      path: "Documents/a.md",
      kind: "file",
      size: 5,
      contentType: "text/markdown",
    });
  });

  it("never shows the marker that makes an empty folder exist", async () => {
    await fs.createFolder("Documents/empty");
    expect([...bucket.objects.keys()]).toContain(`u/${USER}/Documents/empty/${KEEP}`);
    expect(await fs.list("Documents/empty")).toEqual([]);
  });

  it("cannot see another user's files", async () => {
    await fs.write("Documents/mine.md", "mine");
    const other = new Drive(bucket as unknown as R2Bucket, "user-2");
    await other.write("Documents/theirs.md", "theirs");

    expect((await fs.list("Documents")).map((entry) => entry.name)).toEqual(["mine.md"]);
    expect((await other.list("Documents")).map((entry) => entry.name)).toEqual(["theirs.md"]);
  });
});

describe("read and exists", () => {
  it("reads a file back and knows a folder is not one", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "hello");
    await fs.write("Documents/notes/deep.md", "deep");

    expect(await (await fs.read("Documents/a.md"))?.text()).toBe("hello");
    expect(await fs.read("Documents/notes")).toBeNull();
    expect(await fs.isFolder("Documents/notes")).toBe(true);
    expect(await fs.isFolder("Documents/a.md")).toBe(false);
    expect(await fs.exists("Documents/a.md")).toBe(true);
    expect(await fs.exists("Documents/nothing.md")).toBe(false);
  });

  it("treats the standard folders as existing before anything is in them", async () => {
    const { fs } = setup();
    expect(await fs.isFolder("Documents")).toBe(true);
    expect(await fs.exists("")).toBe(true);
  });
});

describe("remove", () => {
  it("deletes a file", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "a");
    expect(await fs.remove("Documents/a.md")).toEqual({ removed: 1 });
    expect(await fs.exists("Documents/a.md")).toBe(false);
  });

  it("deletes a folder and everything under it", async () => {
    const { bucket, fs } = setup();
    await fs.write("Documents/notes/a.md", "a");
    await fs.write("Documents/notes/deep/b.md", "b");
    await fs.write("Documents/keep.md", "keep");

    expect(await fs.remove("Documents/notes")).toEqual({ removed: 2 });
    expect(await fs.exists("Documents/notes")).toBe(false);
    expect([...bucket.objects.keys()]).toEqual([`u/${USER}/Documents/keep.md`]);
  });

  it("refuses home and the folders every home has", async () => {
    const { fs } = setup();
    expect(await fs.remove("")).toMatchObject({ error: expect.stringContaining("Home") });
    expect(await fs.remove("Documents")).toMatchObject({ error: expect.stringContaining("every") });
    expect(await fs.remove(".agents")).toMatchObject({ error: expect.stringContaining("every") });
  });

  it("reports a missing path rather than claiming success", async () => {
    const { fs } = setup();
    expect(await fs.remove("Documents/ghost.md")).toEqual({ error: "Not found" });
  });
});

describe("move", () => {
  it("renames a file, keeping its bytes and type", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "hello", "text/markdown");

    expect(await fs.move("Documents/a.md", "Documents/b.md")).toEqual({ moved: 1 });
    expect(await fs.exists("Documents/a.md")).toBe(false);
    expect(await (await fs.read("Documents/b.md"))?.text()).toBe("hello");
    const [entry] = await fs.list("Documents");
    expect(entry?.contentType).toBe("text/markdown");
  });

  it("moves a folder with everything under it", async () => {
    const { fs } = setup();
    await fs.write("Documents/notes/a.md", "a");
    await fs.write("Documents/notes/deep/b.md", "b");

    expect(await fs.move("Documents/notes", "Downloads/notes")).toEqual({ moved: 2 });
    expect(await fs.exists("Documents/notes")).toBe(false);
    expect(await (await fs.read("Downloads/notes/deep/b.md"))?.text()).toBe("b");
  });

  it("will not overwrite something already there", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "a");
    await fs.write("Documents/b.md", "b");

    expect(await fs.move("Documents/a.md", "Documents/b.md")).toMatchObject({
      error: expect.stringContaining("already exists"),
    });
    expect(await (await fs.read("Documents/b.md"))?.text()).toBe("b");
  });

  it("will not move a folder inside itself", async () => {
    const { fs } = setup();
    await fs.write("Documents/notes/a.md", "a");
    expect(await fs.move("Documents/notes", "Documents/notes/inner")).toMatchObject({
      error: expect.stringContaining("inside itself"),
    });
  });

  it("refuses the folders every home has", async () => {
    const { fs } = setup();
    expect(await fs.move("Documents", "Papers")).toMatchObject({
      error: expect.stringContaining("every"),
    });
  });
});

describe("freeName", () => {
  it("leaves a free name alone", async () => {
    const { fs } = setup();
    expect(await fs.freeName("Uploads", "report.pdf")).toBe("report.pdf");
  });

  it("numbers a taken one, keeping the extension last", async () => {
    const { fs } = setup();
    await fs.write("Uploads/report.pdf", "one");
    expect(await fs.freeName("Uploads", "report.pdf")).toBe("report 2.pdf");

    await fs.write("Uploads/report 2.pdf", "two");
    expect(await fs.freeName("Uploads", "report.pdf")).toBe("report 3.pdf");
  });

  it("handles a name with no extension, and a dotfile", async () => {
    const { fs } = setup();
    await fs.write("Uploads/README", "one");
    expect(await fs.freeName("Uploads", "README")).toBe("README 2");

    await fs.write("Uploads/.env", "one");
    expect(await fs.freeName("Uploads", ".env")).toBe(".env 2");
  });
});

describe("usage", () => {
  it("is zero for an empty home", async () => {
    const { fs } = setup();
    expect(await fs.usage()).toEqual({ bytes: 0, files: 0 });
  });

  it("totals every file in the home, across folders", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "12345");
    await fs.write("Documents/notes/b.md", "123");
    await fs.write("Uploads/c.csv", "1");
    expect(await fs.usage()).toEqual({ bytes: 9, files: 3 });
  });

  it("does not count the markers that make empty folders exist", async () => {
    const { fs } = setup();
    await fs.createFolder("Documents/empty");
    expect(await fs.usage()).toEqual({ bytes: 0, files: 0 });
  });

  it("counts only its own home", async () => {
    const { bucket, fs } = setup();
    await fs.write("Documents/mine.md", "12345");
    const other = new Drive(bucket as unknown as R2Bucket, "user-2");
    await other.write("Documents/theirs.md", "1234567890");

    expect((await fs.usage()).bytes).toBe(5);
    expect((await other.usage()).bytes).toBe(10);
  });
});

describe("room", () => {
  it("allows a file that fits and refuses one that does not", async () => {
    const { fs } = setup();
    expect(await fs.room(1024)).toEqual({ ok: true });
    expect(await fs.room(DRIVE_LIMIT)).toEqual({ ok: true });
    expect(await fs.room(DRIVE_LIMIT + 1)).toEqual({ ok: false, free: DRIVE_LIMIT });
  });

  it("reports what is left once something is stored", async () => {
    const { fs } = setup();
    await fs.write("Documents/a.md", "12345");
    expect(await fs.room(DRIVE_LIMIT - 5)).toEqual({ ok: true });
    expect(await fs.room(DRIVE_LIMIT - 4)).toEqual({ ok: false, free: DRIVE_LIMIT - 5 });
  });
});
