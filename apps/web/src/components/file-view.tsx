"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { ConfirmDialog, NameDialog } from "@/components/dialogs";
import { DriveBreadcrumb } from "@/components/drive-breadcrumb";
import { FileDetailsPanel } from "@/components/file-details-panel";
import { SidePanel } from "@/components/side-panel";
import { FilePreview } from "@/components/preview";
import { hrefFor } from "@/components/drive-nav";
import { formatBytes } from "@/lib/format";
import type { DriveFile } from "@/lib/api";

/**
 * One file, open.
 *
 * It takes the listing's place rather than opening a tab or a modal: the
 * breadcrumb simply grows by one and the pane below it shows the file instead
 * of its siblings. That is what makes a file a destination like a folder —
 * the URL is the same `?path=`, so a file is linkable, the back button goes
 * back to the folder, and the sidebar does not have to know the difference.
 *
 * The details panel stays open beside it for as long as the file is open.
 * It is where a file's actions already live everywhere else in the drive, so
 * the viewer does not repeat them in its own bar — the same three buttons in
 * two places a hand's width apart is a question, not a convenience.
 *
 * Rename and delete navigate afterwards, because the path they acted on no
 * longer exists.
 */

/** Saves the file instead of leaving the thread. */
function download(path: string, name: string) {
  const link = document.createElement("a");
  link.href = `/api/drive/content?path=${encodeURIComponent(path)}`;
  link.download = name;
  link.click();
}

type Pending = { kind: "none" } | { kind: "rename" } | { kind: "delete" };

export function FileView({ node }: { node: DriveFile }) {
  const router = useRouter();
  const { file } = node;
  const [pending, setPending] = useState<Pending>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A different file is a clean slate: a failed rename of the last one is not
  // this one's problem.
  useEffect(() => {
    setPending({ kind: "none" });
    setError(null);
  }, [file.path]);

  const parent = node.trail.at(-2)?.path ?? "";

  async function act(call: () => Promise<Response>, then: () => void) {
    setBusy(true);
    setError(null);
    const response = await call();
    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `The drive answered ${response.status}.`);
      return;
    }
    setPending({ kind: "none" });
    then();
  }

  async function rename(name: string) {
    const to = file.path.slice(0, file.path.length - file.name.length) + name;
    await act(
      () =>
        fetch("/api/drive/rename", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: file.path, name }),
        }),
      // The file is still open, under its new name.
      () => router.replace(hrefFor(to)),
    );
  }

  async function remove() {
    await act(
      () =>
        fetch("/api/drive/delete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: file.path }),
        }),
      // There is nothing to show, so go back to the folder it was in.
      () => router.replace(hrefFor(parent)),
    );
  }

  return (
    <>
      <section className="panel min-w-0 flex-1">
        <header className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
          <div className="flex h-7 items-center gap-2">
            <DriveBreadcrumb trail={node.trail} />

            <span className="flex-1" />

            {/*
            The one action the details panel has no place for: it is about
            this window rather than about the file.
          */}
            <Tool
              onClick={() =>
                window.open(
                  `/api/drive/content?path=${encodeURIComponent(file.path)}&inline`,
                  "_blank",
                )
              }
              label="Open in a new tab"
            >
              <ExternalLink className="size-4" strokeWidth={1.75} />
            </Tool>
          </div>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}
        </header>

        {/*
        Where the folder's column headings are, so the pane below starts at
        the same place whichever of the two you are looking at.
      */}
        <div className="text-muted border-border flex shrink-0 items-center gap-2 border-b px-6 py-1.5 text-xs">
          <span>{formatBytes(file.size)}</span>
          <span aria-hidden>·</span>
          <span className="truncate">{file.contentType ?? "unknown type"}</span>
          {file.updatedAt ? (
            <>
              <span aria-hidden>·</span>
              <Modified at={file.updatedAt} />
            </>
          ) : null}
        </div>

        {/*
        Keyed by path: a different file is a different viewer, with its own
        zoom, page count and scroll position. Resetting that state by hand in
        each viewer means writing the same effect five times and racing each
        viewer's own loading against it.
      */}
        <FilePreview
          key={file.path}
          entry={file}
          onDownload={() => download(file.path, file.name)}
        />

        <NameDialog
          open={pending.kind === "rename"}
          title="Rename"
          label="Name"
          action="Rename"
          initial={file.name}
          busy={busy}
          error={error}
          onSubmit={(name) => void rename(name)}
          onClose={() => setPending({ kind: "none" })}
        />
        <ConfirmDialog
          open={pending.kind === "delete"}
          title="Delete file?"
          body={
            <>
              <span className="text-foreground">{file.name}</span> will be deleted. This cannot be
              undone.
            </>
          }
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setPending({ kind: "none" })}
        />
      </section>

      {/*
        The same card as a single click in the listing puts there, unchanged.
        No `onClose` is passed: the panel belongs to the open file, and the
        way to close it is to leave the file.
      */}
      <SidePanel open width={21}>
        <FileDetailsPanel
          entry={file}
          fixed={false}
          onDownload={() => download(file.path, file.name)}
          onRename={() => setPending({ kind: "rename" })}
          onDelete={() => setPending({ kind: "delete" })}
        />
      </SidePanel>
    </>
  );
}

/**
 * The full date, after mount only.
 *
 * `Intl` resolves `undefined` to the host's locale, and the server's is not
 * the reader's — formatting on both sides is a guaranteed hydration mismatch
 * on any machine not set to the server's locale.
 */
function Modified({ at }: { at: number }) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(at),
      ),
    );
  }, [at]);

  return <span className="truncate">{text}</span>;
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
