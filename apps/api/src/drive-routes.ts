import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { Drive, DRIVE_LIMIT } from "./drive.js";
import { dispositionFor, typeFor } from "./drive-mime.js";
import {
  fileName,
  homePath,
  isHomeFolder,
  joinPath,
  nameOf,
  parentOf,
  trailOf,
  UPLOADS,
} from "./drive-paths.js";
import { requireSession, type AuthedEnv } from "./session.js";

/**
 * The file manager's API.
 *
 * Every route resolves its path through `homePath` and then works through a
 * `Drive` scoped to the signed-in user, so there is no route in which a path
 * and a user id are combined by hand. Mutations take JSON bodies; the two
 * routes a browser has to reach with a plain URL — a listing and a download —
 * take `?path=`.
 */

const MAX_UPLOAD = 100 * 1024 * 1024;

/** Only for the "not enough room" message; the UI does its own formatting. */
function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const pathBody = z.object({ path: z.string().max(1024) });
const namedBody = z.object({ path: z.string().max(1024), name: z.string().max(255) });
const moveBody = z.object({ from: z.string().max(1024), to: z.string().max(1024) });
const textBody = z.object({
  path: z.string().max(1024),
  name: z.string().max(255),
  content: z.string().max(1_000_000).optional(),
});

export const drive = new Hono<AuthedEnv>();

drive.use("/*", requireSession);

/** The drive for whoever is asking. The only place the two are joined. */
function driveFor(c: Context<AuthedEnv>) {
  return new Drive(c.env.DRIVE, c.get("user").id);
}

/**
 * Whatever is at `?path`: a folder with its contents, or a single file.
 *
 * One route for both because a path is a path — the file manager navigates
 * to a file the same way it navigates to a folder, and having it ask "is
 * this a file?" first would be a second round trip to learn something this
 * route has to determine anyway. The response says which it found: a folder
 * carries `entries`, a file carries `file`, and never both.
 *
 * The trail comes back with it rather than being derived in the browser, so
 * the breadcrumb and the body can never disagree about what is open. For a
 * file the trail ends with the file itself, which is what puts its name at
 * the end of the breadcrumb.
 */
async function listFolder(c: Context<AuthedEnv>) {
  const path = homePath(c.req.query("path") ?? "");
  if (path === null) return c.json({ error: "That is not a path in your drive." }, 400);

  const fs = driveFor(c);

  /*
   * Files are checked first, and only when there is a path to check: `head`
   * on home is meaningless, and a name can only be one of the two. A folder
   * is the common case but the cheaper check is the file one — a `head` of
   * a miss costs less than a `list` of a folder that is not there.
   */
  if (path) {
    const object = await fs.head(path);
    if (object) {
      const name = nameOf(path);
      return c.json({
        path,
        trail: trailOf(path),
        file: {
          name,
          path,
          kind: "file",
          size: object.size,
          updatedAt: object.uploaded.getTime(),
          // The stored type if the upload declared one, else the name's.
          contentType: object.httpMetadata?.contentType ?? typeFor(name),
        },
      });
    }
  }

  const entries = await fs.list(path);
  return c.json({ path, trail: trailOf(path), entries });
}

// Both spellings: Hono matches `/` against the mount point without its
// trailing slash, so `/api/drive/` would otherwise be a 404 while
// `/api/drive` worked.
drive.get("/", (c) => listFolder(c));
drive.get("", (c) => listFolder(c));

/** What the sidebar's storage meter reads. */
drive.get("/usage", async (c) => {
  const { bytes, files } = await driveFor(c).usage();
  return c.json({ used: bytes, files, limit: DRIVE_LIMIT });
});

drive.post("/folder", async (c) => {
  const parsed = namedBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `path` and a `name` are required." }, 400);

  const parent = homePath(parsed.data.path);
  const name = fileName(parsed.data.name);
  if (parent === null) return c.json({ error: "That is not a path in your drive." }, 400);
  if (!name) return c.json({ error: "That is not a usable folder name." }, 400);

  const path = joinPath(parent, name);
  const fs = driveFor(c);
  if (await fs.exists(path)) return c.json({ error: `${name} already exists here.` }, 409);

  await fs.createFolder(path);
  return c.json({ path }, 201);
});

/** A new text file, which is what "New file" in the toolbar makes. */
drive.post("/file", async (c) => {
  const parsed = textBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `path` and a `name` are required." }, 400);

  const parent = homePath(parsed.data.path);
  const name = fileName(parsed.data.name);
  if (parent === null) return c.json({ error: "That is not a path in your drive." }, 400);
  if (!name) return c.json({ error: "That is not a usable file name." }, 400);

  const path = joinPath(parent, name);
  const fs = driveFor(c);
  if (await fs.exists(path)) return c.json({ error: `${name} already exists here.` }, 409);

  await fs.write(path, parsed.data.content ?? "", typeFor(name));
  return c.json({ path }, 201);
});

/**
 * An upload.
 *
 * The body is the file and the path is in the query, rather than multipart,
 * so the bytes go to the bucket as a stream instead of being gathered into
 * the Worker's memory first. The browser sets `Content-Length` for a `File`
 * body, which is what R2 needs to take a stream.
 */
drive.put("/content", async (c) => {
  const path = homePath(c.req.query("path"));
  if (path === null || !path) return c.json({ error: "That is not a path in your drive." }, 400);
  if (isHomeFolder(path)) return c.json({ error: "That name is taken by a folder." }, 409);

  const length = Number(c.req.header("content-length") ?? "0");
  if (!Number.isFinite(length) || length <= 0) {
    return c.json({ error: "An upload needs a Content-Length." }, 411);
  }
  if (length > MAX_UPLOAD) {
    return c.json({ error: "That file is larger than 100MB." }, 413);
  }
  if (!c.req.raw.body) return c.json({ error: "No file in the request." }, 400);

  const fs = driveFor(c);
  if (await fs.isFolder(path)) return c.json({ error: "A folder is already here." }, 409);

  const room = await fs.room(length);
  if (!room.ok) {
    return c.json({ error: `Not enough room: ${formatBytes(room.free)} free.` }, 413);
  }

  /*
   * `ifExists=rename` numbers the name instead of replacing the file, which
   * is what the file manager asks for. Dropping a folder of images into a
   * folder that already has one of the same name should give you both — the
   * one outcome nobody wants is the first file silently gone.
   */
  const target =
    c.req.query("ifExists") === "rename"
      ? joinPath(parentOf(path), await fs.freeName(parentOf(path), nameOf(path)))
      : path;

  // The browser's own type when it sent one that says something; the name
  // otherwise. A generic octet-stream from a file picker is worth replacing.
  const sent = c.req.header("content-type");
  const type = sent && sent !== "application/octet-stream" ? sent : typeFor(nameOf(target));

  await fs.write(target, c.req.raw.body, type);
  return c.json({ path: target, name: nameOf(target), size: length }, 201);
});

/**
 * A chat attachment.
 *
 * Separate from `/content` because the caller does not get to choose where it
 * lands: everything sent through a conversation goes to `Uploads`, under a
 * name that is free, and the path it ended up at comes back so the message
 * can name it.
 */
drive.put("/upload", async (c) => {
  const raw = c.req.query("name") ?? "";
  const name = fileName(raw.split("/").pop() ?? "");
  if (!name) return c.json({ error: "That is not a usable file name." }, 400);

  const length = Number(c.req.header("content-length") ?? "0");
  if (!Number.isFinite(length) || length <= 0) {
    return c.json({ error: "An upload needs a Content-Length." }, 411);
  }
  if (length > MAX_UPLOAD) return c.json({ error: "That file is larger than 100MB." }, 413);
  if (!c.req.raw.body) return c.json({ error: "No file in the request." }, 400);

  const fs = driveFor(c);
  const room = await fs.room(length);
  if (!room.ok) {
    return c.json({ error: `Not enough room: ${formatBytes(room.free)} free.` }, 413);
  }

  const free = await fs.freeName(UPLOADS, name);
  const path = joinPath(UPLOADS, free);

  const sent = c.req.header("content-type");
  const type = sent && sent !== "application/octet-stream" ? sent : typeFor(free);

  await fs.write(path, c.req.raw.body, type);
  return c.json({ path, name: free, size: length }, 201);
});

/**
 * A download, or a preview with `?inline`.
 *
 * The content type is always derived from the filename, never taken from
 * whatever the upload claimed, and a preview is only offered for the handful
 * of types a browser can render without running anything. The reason is that
 * this is the user's own origin: an uploaded `.html` or `.svg` served inline
 * with its own type would execute on it, with the session cookie attached.
 * Anything not on the list is sent as an attachment instead, which is also
 * the right answer for a file the browser could not have shown anyway.
 *
 * `sandbox` on top of that, so even a previewable type that turns out to
 * carry script has no origin to use it on.
 */
const PREVIEWABLE = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  // Plain text kinds only. `text/html`, `image/svg+xml` and `application/xml`
  // are deliberately absent: those are the three a browser will execute.
  "text/plain; charset=utf-8",
  "text/markdown; charset=utf-8",
  "text/csv; charset=utf-8",
]);

drive.get("/content", async (c) => {
  const path = homePath(c.req.query("path"));
  if (path === null || !path) return c.json({ error: "That is not a path in your drive." }, 400);

  const object = await driveFor(c).read(path);
  if (!object) return c.json({ error: "Not found" }, 404);

  const name = nameOf(path);
  const type = typeFor(name);
  const inline = c.req.query("inline") !== undefined && PREVIEWABLE.has(type);

  const headers = new Headers({
    "content-type": type,
    "content-length": String(object.size),
    "content-disposition": inline ? `inline; filename="file"` : dispositionFor(name),
    "cache-control": "private, max-age=0, must-revalidate",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
  });

  return new Response(object.body, { headers });
});

drive.post("/rename", async (c) => {
  const parsed = namedBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `path` and a `name` are required." }, 400);

  const path = homePath(parsed.data.path);
  const name = fileName(parsed.data.name);
  if (path === null || !path) return c.json({ error: "That is not a path in your drive." }, 400);
  if (!name) return c.json({ error: "That is not a usable name." }, 400);

  const result = await driveFor(c).move(path, joinPath(parentOf(path), name));
  if ("error" in result) return c.json({ error: result.error }, 409);
  return c.json({ path: joinPath(parentOf(path), name) });
});

drive.post("/move", async (c) => {
  const parsed = moveBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `from` and a `to` are required." }, 400);

  const from = homePath(parsed.data.from);
  const to = homePath(parsed.data.to);
  if (from === null || !from || to === null || !to) {
    return c.json({ error: "That is not a path in your drive." }, 400);
  }

  const result = await driveFor(c).move(from, to);
  if ("error" in result) return c.json({ error: result.error }, 409);
  return c.json({ path: to });
});

drive.post("/delete", async (c) => {
  const parsed = pathBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "A `path` is required." }, 400);

  const path = homePath(parsed.data.path);
  if (path === null || !path) return c.json({ error: "That is not a path in your drive." }, 400);

  const result = await driveFor(c).remove(path);
  if ("error" in result) {
    return c.json({ error: result.error }, result.error === "Not found" ? 404 : 409);
  }
  return c.json(result);
});
