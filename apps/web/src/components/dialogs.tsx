"use client";

import type { FormEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

/**
 * The modal dialogs the app asks things with: a name, and "are you sure".
 *
 * Real `<dialog>` elements rather than `window.prompt` and `window.confirm`,
 * which cannot be styled, cannot be dismissed with the keyboard the way the
 * rest of the app is, and in the case of `confirm` block the page entirely.
 *
 * Shared rather than per-feature. A chat and a file are both things you
 * rename and both things you delete; two dialogs that looked different would
 * be two chances to misread which one you were in.
 */

export function DialogShell({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // The backdrop is the dialog element itself; the card inside stops
        // its own clicks, so this only fires outside it.
        if (event.target === ref.current) onClose();
      }}
      // `m-auto` because Tailwind's preflight zeroes the `margin: auto` a
      // native dialog centres itself with.
      className="text-foreground m-auto bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="panel raised w-96 max-w-[90vw] gap-0 rounded-3xl p-5"
      >
        {children}
      </div>
    </dialog>
  );
}

/**
 * Confirm something that cannot be taken back.
 *
 * `body` says what will go and `action` names the verb, because "Are you
 * sure? / OK" asks the reader to remember what they clicked a moment ago.
 * Nothing here has a trash to recover from, so this dialog is the only
 * chance anybody gets.
 */
export function ConfirmDialog({
  open,
  title,
  body,
  action = "Delete",
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  action?: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <DialogShell open={open} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-muted text-sm">{body}</p>

        {error ? <p className="text-xs text-red-500">{error}</p> : null}

        <div className="flex items-center justify-end gap-2">
          <Secondary onClick={onClose}>Cancel</Secondary>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-1.5 text-sm text-white transition-opacity disabled:opacity-40"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
            {action}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

/** Ask for a name. Used for a new folder, a new file, and a rename. */
export function NameDialog({
  open,
  title,
  label,
  action,
  initial = "",
  busy,
  error,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  label: string;
  action: string;
  initial?: string;
  busy: boolean;
  error: string | null;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const field = useRef<HTMLInputElement>(null);

  // Each opening starts from the name it was given, and with the stem
  // selected — renaming `report.pdf` almost never means renaming the `.pdf`.
  useEffect(() => {
    if (!open) return;
    setName(initial);
    const timer = setTimeout(() => {
      const input = field.current;
      if (!input) return;
      input.focus();
      const dot = initial.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    }, 0);
    return () => clearTimeout(timer);
  }, [open, initial]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    onSubmit(trimmed);
  }

  return (
    <DialogShell open={open} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <h2 className="text-sm font-medium">{title}</h2>

        <label className="flex flex-col gap-2">
          <span className="text-muted text-xs">{label}</span>
          <input
            ref={field}
            value={name}
            onChange={(event) => setName(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="well bg-accent/70 focus:bg-accent border-border rounded-xl border px-3 py-2 text-sm outline-none transition-colors"
            style={{ borderColor: "var(--border)" }}
          />
        </label>

        {error ? <p className="text-xs text-red-500">{error}</p> : null}

        <div className="flex items-center justify-end gap-2">
          <Secondary onClick={onClose}>Cancel</Secondary>
          <button
            type="submit"
            disabled={busy || name.trim().length === 0}
            className="bg-foreground text-background flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm transition-opacity disabled:opacity-40"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
            {action}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

function Secondary({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border hover:bg-accent rounded-full border px-4 py-1.5 text-sm transition-colors"
    >
      {children}
    </button>
  );
}
