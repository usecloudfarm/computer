"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LogOut } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { signOut } from "@/lib/auth-client";
import type { SessionUser } from "@/lib/api";

/**
 * A native `<dialog>`, opened with `showModal()`. Escape to close, focus
 * kept inside, the rest of the page inert and a real `::backdrop` — all of
 * which a div pretending to be a modal has to reimplement, usually badly.
 */
export function ProfileDialog({
  user,
  open,
  onClose,
}: {
  user: SessionUser;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      // Fires for Escape and for `close()` alike, so the parent's state
      // cannot drift out of step with whether the dialog is really open.
      onClose={onClose}
      // A click on the backdrop reports the dialog itself as the target; a
      // click on anything inside reports that child.
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      aria-label="Your account"
      // `m-auto` is what centres a native dialog; Tailwind's preflight zeroes
      // the `margin: auto` the user-agent stylesheet relies on, which parks it
      // in the top-left corner.
      className="text-foreground m-auto bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <div className="panel w-88 max-w-[90vw] p-6">
        <div className="flex flex-col items-center gap-3 pb-5">
          <Avatar name={user.name} kind="person" image={user.image} size="size-20" text="text-xl" />
          <div className="flex flex-col items-center gap-0.5">
            <p className="text-base font-medium">{user.name}</p>
            <p className="text-muted text-sm">{user.email}</p>
          </div>
        </div>

        {/*
          What a session actually knows about the person. Anything richer — a
          display name you can edit, a photo upload, a plan — needs somewhere
          to store it first.
        */}
        <dl className="flex flex-col">
          <Row label="Email" value={user.emailVerified ? "Verified" : "Not verified"} />
          <Row label="Member since" value={formatDate(user.createdAt)} />
          <Row label="User ID" value={user.id} />
        </dl>

        <button
          type="button"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            await signOut();
            onClose();
            router.refresh();
          }}
          className="border-border hover:bg-accent mt-5 flex w-full items-center justify-center gap-2 rounded-lg border py-2 text-sm transition-colors disabled:opacity-50"
        >
          <LogOut className="size-4" strokeWidth={1.75} />
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-border flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-muted shrink-0 text-sm">{label}</dt>
      <dd className="truncate text-sm">{value}</dd>
    </div>
  );
}

/** Fixed locale and UTC: this renders on the server and again in the browser. */
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
