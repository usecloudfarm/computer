"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { authClient } from "@/lib/auth-client";
import type { SessionUser } from "@/lib/api";

export function AccountSettings({ user }: { user: SessionUser }) {
  const router = useRouter();
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = name.trim() !== user.name && name.trim().length > 0;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed) return;

    setError(null);
    setBusy(true);
    // Better Auth owns the user record, so the name goes through its own
    // endpoint rather than a route of ours writing the same row.
    const result = await authClient.updateUser({ name: name.trim() });
    setBusy(false);

    if (result.error) {
      setError(result.error.message ?? "That did not work.");
      return;
    }

    setSaved(true);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <Avatar name={user.name} kind="person" image={user.image} size="size-14" text="text-base" />
        <div className="flex flex-col">
          <span className="text-sm font-medium">{user.name}</span>
          <span className="text-muted text-sm">{user.email}</span>
        </div>
      </div>

      <form onSubmit={save} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm">Name</span>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setSaved(false);
            }}
            maxLength={120}
            className="well bg-accent/70 focus:bg-accent border-border w-full rounded-lg border px-3 py-2 text-sm outline-none"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm">Email</span>
          {/*
            Read-only on purpose. Changing an email means proving the new one,
            and there is no verification flow yet — an editable field here
            would promise something the server cannot do.
          */}
          <input
            value={user.email}
            readOnly
            className="border-border text-muted w-full cursor-not-allowed rounded-lg border bg-transparent px-3 py-2 text-sm outline-none"
          />
          <span className="text-muted text-xs">
            {user.emailVerified ? "Verified." : "Not verified."} Changing it needs email
            verification, which is not set up yet.
          </span>
        </label>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={!changed || busy}
            className="bg-foreground text-background flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-opacity disabled:opacity-40"
          >
            {busy ? <Loader2 className="size-4 animate-spin" strokeWidth={2} /> : null}
            Save
          </button>
          {saved && !changed ? (
            <span className="text-muted flex items-center gap-1.5 text-xs">
              <Check className="size-3.5 text-emerald-500" strokeWidth={2.5} />
              Saved
            </span>
          ) : null}
          {error ? <span className="text-xs text-red-500">{error}</span> : null}
        </div>
      </form>
    </div>
  );
}
