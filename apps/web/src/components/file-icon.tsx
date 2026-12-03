import {
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  File as FileBlank,
  Folder,
} from "lucide-react";

/**
 * What a file looks like before you open it.
 *
 * Grouped by what you would do with the thing rather than by format: every
 * image is one icon, every archive another. A row of twenty different glyphs
 * is harder to scan than a row of five, and the name is right beside it for
 * anyone who needs the exact format.
 */

const GROUPS = [
  {
    icon: FileImage,
    tint: "text-violet-500",
    badge: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "heic", "ico", "bmp", "tiff"],
  },
  {
    icon: FileVideo,
    tint: "text-rose-500",
    badge: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    extensions: ["mp4", "webm", "mov", "avi", "mkv", "m4v"],
  },
  {
    icon: FileAudio,
    tint: "text-pink-500",
    badge: "bg-pink-500/12 text-pink-600 dark:text-pink-400",
    extensions: ["mp3", "wav", "m4a", "aac", "flac", "ogg"],
  },
  {
    icon: FileSpreadsheet,
    tint: "text-emerald-600",
    badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
    extensions: ["csv", "tsv", "xls", "xlsx", "numbers"],
  },
  {
    icon: FileArchive,
    tint: "text-amber-600",
    badge: "bg-amber-500/12 text-amber-700 dark:text-amber-400",
    extensions: ["zip", "gz", "tar", "tgz", "rar", "7z", "bz2"],
  },
  {
    icon: FileCode,
    tint: "text-sky-500",
    badge: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    extensions: [
      "js",
      "jsx",
      "ts",
      "tsx",
      "json",
      "html",
      "css",
      "py",
      "rb",
      "go",
      "rs",
      "sh",
      "sql",
      "yaml",
      "yml",
      "toml",
      "xml",
      "java",
      "c",
      "h",
      "cpp",
      "swift",
      "php",
    ],
  },
  {
    icon: FileText,
    tint: "text-blue-500",
    badge: "bg-blue-500/12 text-blue-600 dark:text-blue-400",
    extensions: ["pdf", "md", "txt", "doc", "docx", "rtf", "log", "pages"],
  },
] as const;

export function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Which family a filename belongs to, if any. */
export function familyOf(name: string) {
  const extension = extensionOf(name);
  return GROUPS.find((candidate) =>
    (candidate.extensions as readonly string[]).includes(extension),
  );
}

/** Whether a file is one a browser will render as a picture. */
export function isImage(name: string) {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif"]);

/**
 * The classes for a filled square badge of a file's type, and the short word
 * to put in it. The extension is the label because it is what the person
 * named the file — "CSV" says more in three characters than any icon does.
 */
export function badgeOf(name: string) {
  const extension = extensionOf(name);
  return {
    classes: familyOf(name)?.badge ?? "bg-accent text-muted",
    // A long extension would not fit the square, and nor would none at all.
    label: extension && extension.length <= 4 ? extension.toUpperCase() : "FILE",
  };
}

export function FileIcon({
  name,
  kind,
  className = "size-5",
}: {
  name: string;
  kind: "folder" | "file";
  className?: string;
}) {
  if (kind === "folder") {
    // Filled, because a folder is the one thing in the list you can go into,
    // and the weight is what makes that readable at a glance.
    return <Folder className={`${className} fill-current text-sky-500/90`} strokeWidth={1.5} />;
  }

  const group = familyOf(name);
  const Glyph = group?.icon ?? FileBlank;

  return <Glyph className={`${className} ${group?.tint ?? "text-muted"}`} strokeWidth={1.5} />;
}
