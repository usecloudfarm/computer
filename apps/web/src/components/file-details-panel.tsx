"use client";

import { Download, Pencil, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { FileIcon } from "@/components/file-icon";
import { formatBytes } from "@/lib/format";
import type { DriveEntry } from "@/lib/api";

/**
 * What a selected file is, on the right.
 *
 * The same card as the chat's details panel, down to its width and the
 * height of its bar: they are the same thing in two places — the third
 * column that answers a question the second one asked — and a reader should
 * not have to notice they were built separately.
 *
 * The actions live in that bar rather than as a stack of rows in the body.
 * There are only three of them, each has an obvious glyph, and in the bar
 * they sit at a fixed place in the panel instead of moving down the page as
 * the facts above them grow.
 */

/** Previewable in an `<img>`, which is a narrower set than the API's. */
const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif"]);

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The long date, in full: the list already has the short one. */
function fullDate(at: number) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(at));
}

export function FileDetailsPanel({
  entry,
  fixed,
  onClose,
  onOpen,
  onDownload,
  onRename,
  onDelete,
}: {
  entry: DriveEntry;
  /** One of the folders every home has: it can be opened, not changed. */
  fixed: boolean;
  /**
   * Omitted where the panel is permanent. The file view keeps it open for as
   * long as the file is open, so there is nothing for an X to close, and a
   * button that does nothing is worse than no button.
   */
  onClose?: () => void;
  onOpen?: () => void;
  onDownload: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const extension = extensionOf(entry.name);
  const isImage = entry.kind === "file" && IMAGES.has(extension);
  const source = `/api/drive/content?path=${encodeURIComponent(entry.path)}&inline`;

  return (
    <aside id="file-details" aria-label={`Details for ${entry.name}`} className="panel w-full">
      <header className="flex h-14 shrink-0 items-center gap-0.5 px-4">
        <h2 className="mr-auto text-sm font-medium">Details</h2>

        {entry.kind === "file" ? (
          <Action onClick={onDownload} label="Download" icon={Download} />
        ) : null}
        {fixed ? null : (
          <>
            <Action onClick={onRename} label="Rename" icon={Pencil} />
            <Action onClick={onDelete} label="Delete" icon={Trash2} danger />
          </>
        )}

        {onClose ? (
          <>
            <span className="bg-border mx-1.5 h-5 w-px shrink-0" aria-hidden />
            <Action onClick={onClose} label="Close details" icon={X} />
          </>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {/*
          A thumbnail for an image and a large glyph for everything else, in
          the same box, so the panel is the same height whichever it is.
          `onDoubleClick` matches the list: the same gesture opens the file
          from either place.
        */}
        <div
          onDoubleClick={onOpen}
          className="bg-accent/60 mb-4 flex aspect-4/3 items-center justify-center overflow-hidden rounded-2xl"
        >
          {isImage ? (
            <img src={source} alt={entry.name} className="max-h-full max-w-full object-contain" />
          ) : (
            <FileIcon name={entry.name} kind={entry.kind} className="size-14" />
          )}
        </div>

        <p className="text-sm font-medium break-words">{entry.name}</p>

        <dl className="mt-3 flex flex-col">
          <Fact label="Kind">
            {entry.kind === "folder"
              ? "Folder"
              : extension
                ? `${extension.toUpperCase()} file`
                : "File"}
          </Fact>
          {entry.kind === "file" ? <Fact label="Size">{formatBytes(entry.size)}</Fact> : null}
          {entry.updatedAt !== null ? (
            <Fact label="Modified">{fullDate(entry.updatedAt)}</Fact>
          ) : null}
          {entry.contentType ? <Fact label="Type">{entry.contentType}</Fact> : null}
          {/*
            The full path, because this is the name the agents use. Somebody
            asking an agent about a file needs to be able to read it off.
          */}
          <Fact label="Where">
            <span className="break-all">~/{entry.path}</span>
          </Fact>
        </dl>

        {fixed ? (
          <p className="text-muted mt-4 text-xs">
            Every account has this folder, so it cannot be renamed or deleted.
          </p>
        ) : null}
      </div>
    </aside>
  );
}

/** The chat panel's row, so the two cards read as one component. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-border flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-muted shrink-0 text-sm">{label}</dt>
      <dd className="min-w-0 text-right text-sm">{children}</dd>
    </div>
  );
}

function Action({
  onClick,
  label,
  icon: Icon,
  danger,
}: {
  onClick: () => void;
  label: string;
  icon: typeof Download;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`flex size-7 shrink-0 items-center justify-center rounded-md transition-colors ${
        danger
          ? "text-muted hover:bg-red-500/10 hover:text-red-500"
          : "text-muted hover:bg-accent hover:text-foreground"
      }`}
    >
      <Icon className="size-4" strokeWidth={1.75} />
    </button>
  );
}
