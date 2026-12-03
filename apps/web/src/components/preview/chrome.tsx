"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { FileIcon } from "@/components/file-icon";
import { formatBytes } from "@/lib/format";
import type { DriveEntry } from "@/lib/api";

/**
 * The furniture every preview shares.
 *
 * Each viewer is otherwise free to be whatever its format needs — a table, a
 * canvas, an `<audio>` — and these are the three states none of them should
 * have to invent: loading, failed, and "there is nothing to show you here".
 */

/** The content URL for a file. `inline` asks the drive to render, not download. */
export function contentUrl(path: string, inline = false): string {
  return `/api/drive/content?path=${encodeURIComponent(path)}${inline ? "&inline" : ""}`;
}

export function PreviewFrame({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-auto">{children}</div>;
}

export function PreviewLoading() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <Loader2 className="text-muted size-5 animate-spin" strokeWidth={2} aria-label="Loading" />
    </div>
  );
}

/**
 * Something went wrong, or the format is not one we render.
 *
 * Both land here on purpose: from where somebody is sitting, "this failed to
 * load" and "this cannot be shown" are the same situation, and the useful
 * thing in either is the file itself. So the message explains, and the button
 * downloads.
 */
export function PreviewNotice({
  entry,
  title,
  detail,
  onDownload,
}: {
  entry: DriveEntry;
  title: string;
  detail?: string;
  onDownload: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <FileIcon name={entry.name} kind="file" className="size-10" />
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-muted mt-1 text-sm">{detail ?? formatBytes(entry.size)}</p>
      </div>
      <button
        type="button"
        onClick={onDownload}
        className="hover:bg-accent border-border rounded-full border px-3 py-1.5 text-sm transition-colors"
      >
        Download
      </button>
    </div>
  );
}
