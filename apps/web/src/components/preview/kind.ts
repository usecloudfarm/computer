/**
 * Which preview a file gets.
 *
 * Decided by extension, not by the stored content type. The extension is
 * what the drive itself trusts — `drive-mime.ts` derives the served type
 * from the name and ignores whatever an upload claimed, precisely so a
 * `.txt` that says it is `text/html` cannot talk its way into being
 * rendered as one. A viewer that went by the declared type would be
 * reintroducing the hole the server closed.
 */
export type PreviewKind =
  "image" | "pdf" | "markdown" | "csv" | "code" | "text" | "audio" | "video" | "none";

/**
 * Extension groups, most specific first.
 *
 * `svg` is deliberately **not** an image here. The drive refuses to serve it
 * inline because an SVG is a document that can carry script, and it would
 * run on this origin with the session cookie attached. So it is shown as
 * source, which is both safe and, for a file somebody is inspecting in a
 * file manager, usually what they wanted anyway.
 */
const GROUPS: readonly (readonly [PreviewKind, readonly string[]])[] = [
  ["image", ["png", "jpg", "jpeg", "gif", "webp", "avif"]],
  ["pdf", ["pdf"]],
  ["markdown", ["md", "markdown", "mdx"]],
  ["csv", ["csv", "tsv"]],
  ["audio", ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"]],
  ["video", ["mp4", "webm", "mov", "m4v"]],
  [
    "code",
    [
      "ts",
      "tsx",
      "js",
      "jsx",
      "mjs",
      "cjs",
      "json",
      "jsonc",
      "json5",
      "css",
      "scss",
      "less",
      "html",
      "htm",
      "xml",
      "svg",
      "vue",
      "svelte",
      "py",
      "rb",
      "go",
      "rs",
      "java",
      "kt",
      "swift",
      "c",
      "h",
      "cc",
      "cpp",
      "hpp",
      "cs",
      "php",
      "pl",
      "lua",
      "sql",
      "sh",
      "bash",
      "zsh",
      "fish",
      "yml",
      "yaml",
      "toml",
      "ini",
      "cfg",
      "conf",
      "env",
      "dockerfile",
      "makefile",
      "gradle",
      "graphql",
      "gql",
      "proto",
      "diff",
      "patch",
    ],
  ],
  ["text", ["txt", "log", "text", "rtf", "srt", "vtt", "license", "gitignore"]],
];

/** Names with no extension that are text all the same. */
const BARE = new Set([
  "readme",
  "license",
  "licence",
  "makefile",
  "dockerfile",
  "procfile",
  "notice",
  "authors",
  "changelog",
  "codeowners",
]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function previewKindOf(name: string): PreviewKind {
  const extension = extensionOf(name);

  if (!extension) {
    // A dotfile is its own name: `.gitignore` has no extension by the rule
    // above, and is text.
    const bare = name.replace(/^\./, "").toLowerCase();
    return BARE.has(bare) || name.startsWith(".") ? "text" : "none";
  }
  for (const [kind, extensions] of GROUPS) {
    if (extensions.includes(extension)) return kind;
  }
  return "none";
}

/** Whether the preview needs the file's text, rather than a URL to it. */
export function readsText(kind: PreviewKind): boolean {
  return kind === "markdown" || kind === "csv" || kind === "code" || kind === "text";
}

/**
 * How much of a file a preview will read.
 *
 * A text viewer that fetches a 200MB log would hang the tab for a minute and
 * then run out of memory laying it out. Two megabytes is roughly 30,000 lines
 * — past the point anybody reads in a pane — and anything larger is offered
 * as a download instead, which is the honest answer.
 */
export const TEXT_LIMIT = 2 * 1024 * 1024;
