/**
 * What a file is, guessed from its name.
 *
 * The browser sends a type with an upload and that one is kept. This is for
 * everything else: a file the agent wrote, a file whose upload arrived
 * without a type, and the `Content-Type` a download is served with.
 *
 * Short on purpose. A long table of media types is a liability rather than a
 * feature — anything missing is served as a download, which is the right
 * answer for an unknown file anyway.
 */

const TYPES: Record<string, string> = {
  // Text the app itself reads and writes
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  json: "application/json; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  ts: "text/plain; charset=utf-8",
  py: "text/plain; charset=utf-8",
  sh: "text/plain; charset=utf-8",
  sql: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  xml: "application/xml",

  // Images
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  heic: "image/heic",
  ico: "image/x-icon",

  // Documents
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",

  // Archives and media
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export const FALLBACK_TYPE = "application/octet-stream";

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function typeFor(name: string): string {
  return TYPES[extensionOf(name)] ?? FALLBACK_TYPE;
}

/**
 * Whether a file is text an agent can be handed as a string.
 *
 * Asked of the name, not the bytes: the agent's read tool needs to refuse a
 * 40MB video before it fetches it, and the extension is what it has to go on
 * at that point.
 */
export function isTextual(name: string): boolean {
  const type = typeFor(name);
  if (type.startsWith("text/")) return true;
  if (type === "application/json" || type.startsWith("application/json;")) return true;
  if (type === "application/xml") return true;
  // A file with no extension at all is usually a README or a config.
  return extensionOf(name) === "";
}

/**
 * `Content-Disposition` for a download.
 *
 * Both forms, because the plain one cannot carry a non-ASCII name and some
 * clients ignore the encoded one. The ASCII fallback is stripped rather than
 * transliterated, and quotes and backslashes go with it so the header cannot
 * be broken out of.
 */
export function dispositionFor(name: string): string {
  /* eslint-disable-next-line no-control-regex */
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
