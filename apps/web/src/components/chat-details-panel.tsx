"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { ProviderIcon, providerLabel } from "@/components/provider-icon";
import { ConfirmDialog, NameDialog } from "@/components/dialogs";
import type { Chat } from "@/lib/api";

export function ChatDetailsPanel({
  chat,
  messageCount,
  onClose,
}: {
  chat: Chat;
  messageCount: number;
  onClose: () => void;
}) {
  const router = useRouter();
  /** Which dialog is up, if either. Never both. */
  const [asking, setAsking] = useState<"none" | "rename" | "delete">("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Rename the chat.
   *
   * The title is also the agent's name — it is what the prompt calls it and
   * what the avatar is drawn from — so this is closer to renaming a person
   * than renaming a file. Which is why it asks in a dialog rather than
   * turning the heading into an editable field somebody could change by
   * leaning on the keyboard.
   */
  async function rename(title: string) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/chats/${chat.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title }),
    });
    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `The API answered ${response.status}.`);
      return;
    }

    setAsking("none");
    // The name is on the thread's own bar and in the list as well as here.
    router.refresh();
  }

  /**
   * Delete the chat and everything the agent kept for it.
   *
   * Deleting is the one thing a chat can have done to it that is not about
   * reading it, which is why it is here rather than on every row of the
   * list: a button beside fourteen names is fourteen chances to hit the
   * wrong one, and this way you have already opened the thread you are
   * about to destroy.
   */
  async function remove() {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/chats/${chat.id}`, { method: "DELETE" });
    setBusy(false);

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `The API answered ${response.status}.`);
      return;
    }

    setAsking("none");
    // Nothing to go back to: the thread this panel describes is gone.
    router.push("/");
    router.refresh();
  }

  return (
    <aside id="chat-details" aria-label={`Details for ${chat.title}`} className="panel w-full">
      <header className="flex h-14 shrink-0 items-center gap-0.5 px-4">
        <h2 className="mr-auto text-sm font-medium">Details</h2>

        {/* The same bar, in the same order, as the file manager's. */}
        <button
          type="button"
          onClick={() => setAsking("rename")}
          title="Rename chat"
          aria-label="Rename chat"
          className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors"
        >
          <Pencil className="size-4" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={() => setAsking("delete")}
          title="Delete chat"
          aria-label="Delete chat"
          className="text-muted flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-red-500/10 hover:text-red-500"
        >
          <Trash2 className="size-4" strokeWidth={1.75} />
        </button>

        <span className="bg-border mx-1.5 h-5 w-px shrink-0" aria-hidden />

        <button
          type="button"
          onClick={onClose}
          title="Close details"
          aria-label="Close details"
          className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <div className="flex flex-col items-center gap-3 pb-6">
          <Avatar
            name={chat.title}
            kind={chat.peerKind}
            image={chat.peerImage}
            shape={chat.avatarShape}
            colour={chat.avatarColour}
            size="size-20"
            text="text-xl"
          />
          <div className="flex flex-col items-center gap-1.5">
            <p className="text-base font-medium">{chat.title}</p>
            <span className="border-border text-muted rounded-full border px-2 py-0.5 text-xs">
              {chat.peerKind === "bot" ? "Bot" : "Person"}
            </span>
          </div>
        </div>

        {/*
          Everything a chat actually knows about who it is with. There is no
          profile behind a peer yet — a bio, a status, shared files and the
          rest all need somewhere to live first.
        */}
        <dl className="flex flex-col">
          {/*
            Who answers, before how much was said. A chat's model is the
            thing most likely to explain why it behaves as it does, and the
            API resolves the stored null to the model that will actually
            answer — so this never says "default" at somebody.
          */}
          {chat.provider ? (
            <Row
              label="Model"
              value={
                <span className="flex items-center justify-end gap-2">
                  <ProviderIcon provider={chat.provider} className="size-5" glyph={13} />
                  <span className="truncate">{chat.model ?? providerLabel(chat.provider)}</span>
                </span>
              }
            />
          ) : null}
          {chat.provider ? <Row label="Provider" value={providerLabel(chat.provider)} /> : null}
          <Row label="Messages" value={String(messageCount)} />
          <Row label="Started" value={formatDate(chat.createdAt)} />
          <Row label="Last active" value={formatDate(chat.updatedAt)} />
        </dl>
      </div>

      <NameDialog
        open={asking === "rename"}
        title="Rename chat"
        label="Name"
        action="Rename"
        initial={chat.title}
        busy={busy}
        error={error}
        onSubmit={(title) => void rename(title)}
        onClose={() => setAsking("none")}
      />

      <ConfirmDialog
        open={asking === "delete"}
        title="Delete chat?"
        body={
          <>
            <span className="text-foreground">{chat.title}</span> will be deleted, along with its
            messages, what it remembers, and its working files. This cannot be undone.
          </>
        }
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onClose={() => setAsking("none")}
      />
    </aside>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="border-border flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-muted shrink-0 text-sm">{label}</dt>
      <dd className="min-w-0 text-right text-sm">{value}</dd>
    </div>
  );
}

/** Fixed locale and UTC: this renders on the server and again in the browser. */
function formatDate(timestamp: number) {
  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
