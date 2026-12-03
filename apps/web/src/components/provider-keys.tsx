"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { ProviderIcon } from "@/components/provider-icon";
import type { ProviderSummary } from "@/lib/api";

/**
 * The providers, as one list rather than a stack of cards.
 *
 * A card per row says each provider is its own thing to consider. They are
 * not — they are one setting with several rows, and a rule between them says
 * that while a gap and a border each time does not. The fill is `accent`,
 * the surface this app already uses for anything sitting on top of a panel,
 * so the group reads as raised on dark and inset on light without needing a
 * second colour invented for it.
 */
export function ProviderKeys({ providers }: { providers: ProviderSummary[] }) {
  return (
    <ul className="border-border bg-accent/50 flex flex-col overflow-hidden rounded-2xl border">
      {providers.map((provider) => (
        // The last row has no rule under it; the card's own edge is there.
        <li key={provider.id} className="border-border border-b last:border-b-0">
          <ProviderRow provider={provider} />
        </li>
      ))}
    </ul>
  );
}

function ProviderRow({ provider }: { provider: ProviderSummary }) {
  const [editing, setEditing] = useState(false);

  return (
    <div className="flex items-center justify-between gap-4 p-4">
      <div className="flex min-w-0 items-center gap-3">
        <ProviderIcon provider={provider.id} />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium">{provider.label}</span>
          {provider.configured ? (
            <span className="text-muted flex items-center gap-1.5 text-xs">
              <Check className="size-3.5 text-emerald-500" strokeWidth={2.5} />
              {/* The last four characters, which is all the server will give
                  us: enough to tell two keys apart, useless to anyone else. */}
              Key ending <span>{provider.hint}</span>
            </span>
          ) : (
            <span className="text-muted text-xs">No key yet</span>
          )}
        </div>
      </div>

      {/* One control per state: a pencil once there is something to edit, a
          call to action while there is not. */}
      <div className="shrink-0">
        {provider.configured ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-haspopup="dialog"
            title={`Edit the ${provider.label} key`}
            aria-label={`Edit the ${provider.label} key`}
            className="text-muted hover:bg-accent hover:text-foreground flex size-8 items-center justify-center rounded-lg transition-colors"
          >
            <Pencil className="size-4" strokeWidth={1.75} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-haspopup="dialog"
            className="rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500"
          >
            Add key
          </button>
        )}
      </div>

      <ProviderKeyDialog provider={provider} open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}

/**
 * A native `<dialog>`, for the same reasons the account modal is one: Escape,
 * focus kept inside, the rest of the page inert, and a real `::backdrop`.
 * Typing a secret deserves a surface of its own rather than a field that
 * unfolds inside a row.
 */
function ProviderKeyDialog({
  provider,
  open,
  onClose,
}: {
  provider: ProviderSummary;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // A dialog that reopens should not still be showing the last attempt's
  // error, and should never be stuck busy after a failed close.
  useEffect(() => {
    if (open) {
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = String(new FormData(event.currentTarget).get("key") ?? "").trim();
    if (!key) return;

    setError(null);
    setBusy(true);
    const response = await fetch(`/api/settings/providers/${provider.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    setBusy(false);

    if (!response.ok) {
      setError(await messageFor(response));
      return;
    }

    onClose();
    router.refresh();
  }

  async function remove() {
    setError(null);
    setBusy(true);
    const response = await fetch(`/api/settings/providers/${provider.id}`, { method: "DELETE" });
    setBusy(false);

    if (!response.ok) {
      setError(await messageFor(response));
      return;
    }

    onClose();
    router.refresh();
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      aria-label={`${provider.label} API key`}
      // `m-auto` centres it: Tailwind's preflight zeroes the `margin: auto`
      // the user-agent stylesheet relies on.
      className="text-foreground m-auto bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <div className="panel w-96 max-w-[90vw] p-5">
        <header className="flex items-center gap-3">
          <ProviderIcon provider={provider.id} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">{provider.label}</span>
            <span className="text-muted text-xs">
              {provider.configured ? (
                <>
                  Key ending <span>{provider.hint}</span>
                </>
              ) : (
                "No key yet"
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            aria-label="Close"
            className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </header>

        <form onSubmit={save} className="mt-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs">{provider.configured ? "Replace the key" : "API key"}</span>
            {/*
              `type="password"` so a secret typed on a shared screen is not
              on show — but a password field is exactly what a password
              manager wants to fill. `autocomplete="off"` is ignored on these;
              `new-password` is the value browsers honour, and the two data
              attributes are what 1Password and LastPass read. Without them
              the field arrives pre-filled with a saved website password, and
              saving it would store that as an API key.
            */}
            <input
              name="key"
              type="password"
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              spellCheck={false}
              autoFocus
              placeholder={`${provider.label} API key`}
              className="well bg-accent/70 focus:bg-accent border-border placeholder:text-muted w-full rounded-lg border px-3 py-2 text-sm outline-none"
            />
            <span className="text-muted text-xs">
              Stored sealed. It is never sent back to this page.
            </span>
          </label>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}

          <div className="flex items-center justify-end gap-2">
            {/* Secondary to Save's primary: same pill, outline instead of
                fill, so the destructive one reads as the lesser of the two
                rather than competing with it. */}
            {provider.configured ? (
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                className="border-border hover:bg-accent shrink-0 rounded-full border px-4 py-2 text-xs font-medium transition-colors disabled:opacity-50"
              >
                Remove key
              </button>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
              Save
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

async function messageFor(response: Response) {
  if (response.status === 401) return "Your session expired. Sign in again.";
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `API answered ${response.status}`;
}
