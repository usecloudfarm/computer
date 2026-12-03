"use client";

import { previewKindOf, readsText, TEXT_LIMIT } from "./kind";
import { PreviewLoading, PreviewNotice } from "./chrome";
import { useFileText } from "./use-file-text";
import { ImagePreview } from "./image";
import { PdfPreview } from "./pdf";
import { MarkdownPreview } from "./markdown";
import { TablePreview } from "./table";
import { TextPreview } from "./text";
import { MediaPreview } from "./media";
import { formatBytes } from "@/lib/format";
import type { DriveEntry } from "@/lib/api";

/**
 * One file, previewed by whatever its format deserves.
 *
 * A dispatcher rather than one component with eight branches in it: an image
 * viewer wants zoom state, a table wants a parser, a code view wants a
 * tokeniser, and none of them want each other's. The only thing they share
 * is this decision and the chrome in `chrome.tsx`.
 *
 * The text-backed viewers are grouped because they share one fetch. The rest
 * are given a URL and left to load it themselves — handing an `<img>` or a
 * `<video>` bytes we already downloaded would be slower and would hold the
 * whole file in memory for no gain.
 */
export function FilePreview({ entry, onDownload }: { entry: DriveEntry; onDownload: () => void }) {
  const kind = previewKindOf(entry.name);
  const text = useFileText(entry.path, entry.size, readsText(kind));

  if (entry.size === 0) {
    return (
      <PreviewNotice
        entry={entry}
        title="This file is empty."
        detail="Nothing has been written to it yet."
        onDownload={onDownload}
      />
    );
  }

  if (kind === "image") return <ImagePreview entry={entry} onDownload={onDownload} />;
  if (kind === "pdf") return <PdfPreview entry={entry} onDownload={onDownload} />;
  if (kind === "audio" || kind === "video") {
    return <MediaPreview entry={entry} video={kind === "video"} onDownload={onDownload} />;
  }

  if (!readsText(kind)) {
    return (
      <PreviewNotice
        entry={entry}
        title="There is no preview for this kind of file."
        detail={`${formatBytes(entry.size)} · ${entry.contentType ?? "unknown type"}`}
        onDownload={onDownload}
      />
    );
  }

  if (text.status === "loading") return <PreviewLoading />;
  if (text.status === "error") {
    return (
      <PreviewNotice
        entry={entry}
        title={
          entry.size > TEXT_LIMIT
            ? "This file is too large to show here."
            : "This file could not be read."
        }
        detail={
          entry.size > TEXT_LIMIT
            ? `${formatBytes(entry.size)} · previews stop at ${formatBytes(TEXT_LIMIT)}.`
            : text.message
        }
        onDownload={onDownload}
      />
    );
  }

  if (kind === "markdown") return <MarkdownPreview name={entry.name} text={text.text} />;
  if (kind === "csv") return <TablePreview name={entry.name} text={text.text} />;
  return <TextPreview name={entry.name} text={text.text} highlight={kind === "code"} />;
}
