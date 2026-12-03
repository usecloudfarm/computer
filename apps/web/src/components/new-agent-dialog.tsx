"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { BotFace, botColour, COLOUR_COUNT, SHAPE_COUNT } from "@/components/bot-face";
import { ProviderIcon } from "@/components/provider-icon";
import type { Chat, ProviderSummary } from "@/lib/api";

/**
 * Everything an agent needs before it can exist: who answers, what it is
 * called, and what it looks like. Asked once, up front, because all three
 * are cheap to choose and awkward to change once a conversation has started.
 */
export function NewAgentDialog({
  providers,
  open,
  onClose,
}: {
  providers: ProviderSummary[];
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);

  const ready = providers.filter((provider) => provider.configured);
  const [provider, setProvider] = useState(ready[0]?.id ?? null);
  const [name, setName] = useState("");
  const [shape, setShape] = useState(0);
  const [colour, setColour] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // A fresh face and a clear form each time it opens, so the last agent's
  // choices are not the next one's defaults.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    setName("");
    setShape(Math.floor(Math.random() * SHAPE_COUNT));
    setColour(Math.floor(Math.random() * COLOUR_COUNT));
    setProvider(ready[0]?.id ?? null);
    // `ready` is derived from props and stable for the life of one opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title || !provider || busy) return;

    setError(null);
    setBusy(true);
    const response = await fetch("/api/chats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title,
        peerKind: "bot",
        provider,
        avatarShape: shape,
        avatarColour: colour,
      }),
    });
    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `API answered ${response.status}`);
      return;
    }

    const { chat } = (await response.json()) as { chat: Chat };
    onClose();
    router.push(`/c/${chat.id}`);
    router.refresh();
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      aria-label="New agent"
      className="text-foreground m-auto bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <div className="panel w-[26rem] max-w-[92vw] p-5">
        <header className="flex items-center gap-3">
          <BotFace name={name || "agent"} shape={shape} colour={colour} className="size-10" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">New agent</span>
            <span className="text-muted text-xs">Pick who answers, and what to call it.</span>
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

        <form onSubmit={create} className="mt-5 flex flex-col gap-5">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs">Name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoFocus
              placeholder="Release Captain"
              className="well bg-accent/70 focus:bg-accent border-border placeholder:text-muted w-full rounded-lg border px-3 py-2 text-sm outline-none"
            />
          </label>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs">Model provider</legend>
            {ready.length === 0 ? (
              <p className="text-muted text-xs">
                No provider has a key yet. Add one in Settings → Models first.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {ready.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setProvider(option.id)}
                    aria-pressed={provider === option.id}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                      provider === option.id
                        ? "border-blue-500 bg-blue-500/10"
                        : "border-border hover:bg-accent"
                    }`}
                  >
                    <ProviderIcon provider={option.id} />
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs">Icon</legend>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: SHAPE_COUNT }, (_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setShape(index)}
                  aria-pressed={shape === index}
                  aria-label={`Shape ${index + 1}`}
                  className={`flex size-10 items-center justify-center rounded-xl border transition-colors ${
                    shape === index
                      ? "border-blue-500 bg-blue-500/10"
                      : "border-border hover:bg-accent"
                  }`}
                >
                  <BotFace
                    name={name || "agent"}
                    shape={index}
                    colour={colour}
                    className="size-6"
                  />
                </button>
              ))}
            </div>
            {/* Colour on its own, as plain swatches: repeating the face
                eight times said nothing the shape row had not already said,
                and made the choice harder to scan. */}
            <div className="mt-1 flex gap-1.5">
              {Array.from({ length: COLOUR_COUNT }, (_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setColour(index)}
                  aria-pressed={colour === index}
                  aria-label={`Colour ${index + 1}`}
                  className={`flex size-10 items-center justify-center rounded-xl border transition-colors ${
                    colour === index
                      ? "border-blue-500 bg-blue-500/10"
                      : "border-border hover:bg-accent"
                  }`}
                >
                  <span
                    style={{ backgroundColor: botColour("", index) }}
                    className="size-6 rounded-full"
                  />
                </button>
              ))}
            </div>
          </fieldset>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border-border hover:bg-accent shrink-0 rounded-full border px-4 py-2 text-xs font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim() || !provider}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
              {busy ? "Starting…" : "Create agent"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
