"use client";

import { useRouter } from "next/navigation";
import type { DragEvent, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { FilePlus, FolderPlus, Loader2, Upload } from "lucide-react";
import { ConfirmDialog, NameDialog } from "@/components/dialogs";
import { FileDetailsPanel } from "@/components/file-details-panel";
import { SidePanel } from "@/components/side-panel";
import { DriveBreadcrumb } from "@/components/drive-breadcrumb";
import { FileIcon } from "@/components/file-icon";
import { hrefFor } from "@/components/drive-nav";
import { formatBytes, formatWhen } from "@/lib/format";
import type { DriveEntry, DriveFolder } from "@/lib/api";

/**
 * The drive, as a Finder window.
 *
 * The open folder is in the URL rather than in component state, so a folder
 * is a link you can share, the back button works, and the quick links in the
 * sidebar are ordinary `<Link>`s rather than something that has to reach into
 * this component. Everything that changes the drive goes through the API and
 * then `router.refresh()`: the server is the one that knows what is in a
 * folder, and keeping a second copy here is how a file manager starts showing
 * files that are not there.
 *
 * Selection, and only selection, is local — it is about this window, not
 * about the drive.
 */

/**
 * Fetch the bytes as a download rather than a navigation, so the browser
 * saves the file instead of leaving the thread.
 */
function download(entry: DriveEntry) {
  const link = document.createElement("a");
  link.href = `/api/drive/content?path=${encodeURIComponent(entry.path)}`;
  link.download = entry.name;
  link.click();
}

/** The four folders the layout guarantees. They have no rename or delete. */
const FIXED = new Set(["Documents", "Downloads", "Uploads", ".agents"]);

type Pending =
  | { kind: "none" }
  | { kind: "folder" }
  | { kind: "file" }
  | { kind: "rename"; entry: DriveEntry }
  | { kind: "delete"; entry: DriveEntry };

export function FileBrowser({ folder }: { folder: DriveFolder }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  /*
   * Dates are formatted after mount, never during it.
   *
   * `Intl` resolves `undefined` to the host's locale, and the server's is not
   * the reader's — formatting on both sides is a guaranteed hydration
   * mismatch on any machine that is not set to the server's locale.
   */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // A folder you have just opened has nothing selected in it.
  useEffect(() => {
    setSelected(null);
    setError(null);
  }, [folder.path]);

  const entries = folder.entries;
  const current = entries.find((entry) => entry.path === selected) ?? null;
  const parent = folder.trail.at(-2)?.path ?? "";

  /**
   * Opening is navigation, for a file as much as for a folder.
   *
   * Both push the same `?path=`, and the page decides what to render from
   * what the drive says is there. A file that has no preview still opens —
   * the viewer says so and offers the download, which is more useful than a
   * double-click that appears to do nothing but drop a file in Downloads.
   */
  function open(entry: DriveEntry) {
    router.push(hrefFor(entry.path));
  }

  /** Every mutation looks the same from here: call, then let the server say. */
  async function act(path: string, call: () => Promise<Response>) {
    setBusy(true);
    setError(null);
    const response = await call();
    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `The drive answered ${response.status}.`);
      return false;
    }

    setPending({ kind: "none" });
    setSelected(path);
    router.refresh();
    return true;
  }

  async function createFolder(name: string) {
    await act(`${folder.path ? `${folder.path}/` : ""}${name}`, () =>
      fetch("/api/drive/folder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: folder.path, name }),
      }),
    );
  }

  async function createFile(name: string) {
    await act(`${folder.path ? `${folder.path}/` : ""}${name}`, () =>
      fetch("/api/drive/file", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: folder.path, name }),
      }),
    );
  }

  async function rename(entry: DriveEntry, name: string) {
    const to = entry.path.slice(0, entry.path.length - entry.name.length) + name;
    await act(to, () =>
      fetch("/api/drive/rename", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: entry.path, name }),
      }),
    );
  }

  async function remove(entry: DriveEntry) {
    const gone = await act(entry.path, () =>
      fetch("/api/drive/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: entry.path }),
      }),
    );
    if (gone) setSelected(null);
  }

  /** Drag a row onto a folder row to move it there. */
  async function move(from: string, into: string) {
    const name = from.slice(from.lastIndexOf("/") + 1);
    await act(`${into}/${name}`, () =>
      fetch("/api/drive/move", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from, to: `${into}/${name}` }),
      }),
    );
  }

  /**
   * Upload, one file at a time.
   *
   * Sequentially rather than all at once: the names are assigned by the
   * server, and two concurrent uploads of `shot.png` would both be told the
   * same free name and one would land on the other.
   */
  async function upload(files: File[]) {
    if (files.length === 0) return;

    setError(null);
    setUploading({ done: 0, total: files.length });
    const failed: string[] = [];

    for (const [index, file] of files.entries()) {
      setUploading({ done: index, total: files.length });
      const path = folder.path ? `${folder.path}/${file.name}` : file.name;
      const response = await fetch(
        `/api/drive/content?path=${encodeURIComponent(path)}&ifExists=rename`,
        {
          method: "PUT",
          // The browser sets Content-Length for a File, which is what lets
          // the Worker stream it to the bucket instead of buffering it.
          headers: file.type ? { "content-type": file.type } : {},
          body: file,
        },
      );
      if (!response.ok) failed.push(file.name);
    }

    setUploading(null);
    if (failed.length > 0) {
      setError(
        failed.length === files.length
          ? `Could not upload ${failed[0]}.`
          : `Could not upload ${failed.length} of ${files.length} files.`,
      );
    }
    router.refresh();
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDropping(false);
    // A row being dragged within the window has no files on it.
    const files = [...event.dataTransfer.files];
    if (files.length > 0) void upload(files);
  }

  /** Arrows move the selection, Enter opens, Backspace goes up. */
  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === "Backspace" && folder.path) {
      event.preventDefault();
      router.push(hrefFor(parent));
      return;
    }
    if (entries.length === 0) return;

    const index = entries.findIndex((entry) => entry.path === selected);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.min(Math.max(index + step, 0), entries.length - 1);
      setSelected(entries[index === -1 ? 0 : next]!.path);
      return;
    }
    if (event.key === "Enter" && current) {
      event.preventDefault();
      open(current);
    }
    if (event.key === "Escape") setSelected(null);
  }

  const fixed = current ? FIXED.has(current.path) : false;

  return (
    <>
      <section
        className={`panel relative min-w-0 flex-1 transition-colors ${dropping ? "bg-accent/40" : ""}`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(event) => {
          // Only when the pointer leaves the pane, not when it crosses a row.
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false);
        }}
        onDrop={onDrop}
      >
        <header className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
          <div className="flex h-7 items-center gap-2">
            <DriveBreadcrumb trail={folder.trail} />

            <span className="flex-1" />

            <Tool onClick={() => setPending({ kind: "folder" })} label="New folder">
              <FolderPlus className="size-4" strokeWidth={1.75} />
            </Tool>
            <Tool onClick={() => setPending({ kind: "file" })} label="New file">
              <FilePlus className="size-4" strokeWidth={1.75} />
            </Tool>
            <Tool onClick={() => picker.current?.click()} label="Upload files">
              {uploading ? (
                <Loader2 className="size-4 animate-spin" strokeWidth={2} />
              ) : (
                <Upload className="size-4" strokeWidth={1.75} />
              )}
            </Tool>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void upload([...(event.target.files ?? [])]);
                // Cleared, or picking the same file twice in a row does nothing.
                event.target.value = "";
              }}
            />
          </div>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}
          {uploading ? (
            <p className="text-muted text-xs">
              Uploading {uploading.done + 1} of {uploading.total}…
            </p>
          ) : null}
        </header>

        {/* The column headings sit outside the scroller so they stay put. */}
        <div className="text-muted border-border flex shrink-0 items-center gap-3 border-b px-6 py-1.5 text-xs">
          <span className="min-w-0 flex-1">Name</span>
          <span className="w-20 text-right">Size</span>
          <span className="w-28 text-right">Modified</span>
        </div>

        <ul
          ref={listRef}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onClick={(event) => {
            // Clicking the empty space below the rows clears the selection.
            if (event.target === listRef.current) setSelected(null);
          }}
          className="min-h-0 flex-1 overflow-y-auto p-2 outline-none"
        >
          {entries.length === 0 ? (
            <p className="text-muted px-4 py-6 text-sm">
              This folder is empty. Drop files here, or use the buttons above.
            </p>
          ) : (
            entries.map((entry) => (
              <Row
                key={entry.path}
                entry={entry}
                selected={entry.path === selected}
                mounted={mounted}
                busy={busy}
                onSelect={() => setSelected(entry.path)}
                onOpen={() => open(entry)}
                onMoveInto={(from) => void move(from, entry.path)}
              />
            ))
          )}
        </ul>

        <NameDialog
          open={pending.kind === "folder"}
          title="New folder"
          label="Name"
          action="Create"
          initial="untitled folder"
          busy={busy}
          error={error}
          onSubmit={(name) => void createFolder(name)}
          onClose={() => setPending({ kind: "none" })}
        />
        <NameDialog
          open={pending.kind === "file"}
          title="New file"
          label="Name, with its extension"
          action="Create"
          initial="untitled.md"
          busy={busy}
          error={error}
          onSubmit={(name) => void createFile(name)}
          onClose={() => setPending({ kind: "none" })}
        />
        <NameDialog
          open={pending.kind === "rename"}
          title="Rename"
          label="Name"
          action="Rename"
          initial={pending.kind === "rename" ? pending.entry.name : ""}
          busy={busy}
          error={error}
          onSubmit={(name) => {
            if (pending.kind === "rename") void rename(pending.entry, name);
          }}
          onClose={() => setPending({ kind: "none" })}
        />
        {/*
          The drive's own wording for the shared confirmation. A folder takes
          its contents with it, which is the part worth spelling out.
        */}
        <ConfirmDialog
          open={pending.kind === "delete"}
          title={
            pending.kind === "delete" && pending.entry.kind === "folder"
              ? "Delete folder?"
              : "Delete file?"
          }
          body={
            <>
              <span className="text-foreground">
                {pending.kind === "delete" ? pending.entry.name : ""}
              </span>
              {pending.kind === "delete" && pending.entry.kind === "folder"
                ? " and everything inside it will be deleted. This cannot be undone."
                : " will be deleted. This cannot be undone."}
            </>
          }
          busy={busy}
          error={error}
          onConfirm={() => {
            if (pending.kind === "delete") void remove(pending.entry);
          }}
          onClose={() => setPending({ kind: "none" })}
        />
      </section>

      {/*
        Clicking a row opens this; clicking the empty space below the rows
        closes it again, because that is what clears the selection.
      */}
      <SidePanel open={current !== null} width={21}>
        {current ? (
          <FileDetailsPanel
            entry={current}
            fixed={fixed}
            onClose={() => setSelected(null)}
            onOpen={() => open(current)}
            onDownload={() => download(current)}
            onRename={() => setPending({ kind: "rename", entry: current })}
            onDelete={() => setPending({ kind: "delete", entry: current })}
          />
        ) : null}
      </SidePanel>
    </>
  );
}

function Row({
  entry,
  selected,
  mounted,
  busy,
  onSelect,
  onOpen,
  onMoveInto,
}: {
  entry: DriveEntry;
  selected: boolean;
  mounted: boolean;
  busy: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onMoveInto: (from: string) => void;
}) {
  const [over, setOver] = useState(false);
  const droppable = entry.kind === "folder";

  return (
    <li>
      <div
        role="button"
        tabIndex={-1}
        aria-selected={selected}
        draggable={!busy}
        onDragStart={(event) => {
          event.dataTransfer.setData("application/x-cloudfarm-path", entry.path);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          const from = event.dataTransfer.types.includes("application/x-cloudfarm-path");
          if (!droppable || !from) return;
          event.preventDefault();
          event.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          if (!droppable) return;
          const from = event.dataTransfer.getData("application/x-cloudfarm-path");
          setOver(false);
          if (!from) return;
          event.preventDefault();
          event.stopPropagation();
          // Dropping a folder onto itself is a no-op, not an error.
          if (from !== entry.path) onMoveInto(from);
        }}
        onClick={onSelect}
        onDoubleClick={onOpen}
        className={`flex cursor-default items-center gap-3 rounded-xl px-4 py-2 transition-colors select-none ${
          over ? "bg-accent ring-border ring-1" : selected ? "bg-accent" : "hover:bg-accent/50"
        }`}
      >
        <FileIcon name={entry.name} kind={entry.kind} className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm">{entry.name}</span>
        <span className="text-muted w-20 shrink-0 text-right text-xs tabular-nums">
          {entry.kind === "folder" ? "—" : formatBytes(entry.size)}
        </span>
        <span className="text-muted w-28 shrink-0 text-right text-xs tabular-nums">
          {mounted ? formatWhen(entry.updatedAt) : ""}
        </span>
      </div>
    </li>
  );
}

function Tool({
  onClick,
  label,
  danger,
  children,
}: {
  onClick: () => void;
  label: string;
  danger?: boolean;
  children: React.ReactNode;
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
      {children}
    </button>
  );
}
