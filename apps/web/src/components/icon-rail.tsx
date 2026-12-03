"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  BubbleChatIcon,
  DashboardSquare01Icon,
  Folder01Icon,
  Settings01Icon,
  TaskDaily01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { IconSvgElement } from "@hugeicons/react";
import { Avatar } from "@/components/avatar";
import { ProfileDialog } from "@/components/profile-dialog";
import type { SessionUser } from "@/lib/api";

type Destination = { href: string; label: string; icon: IconSvgElement };

// Chat is the only one built so far; the rest are routed but empty, so the
// rail can be judged at its real height and the links already go somewhere.
const destinations: Destination[] = [
  { href: "/", label: "Chat", icon: BubbleChatIcon },
  { href: "/tasks", label: "Tasks", icon: TaskDaily01Icon },
  { href: "/files", label: "Files", icon: Folder01Icon },
  { href: "/apps", label: "Apps", icon: DashboardSquare01Icon },
];

export function IconRail({ user }: { user: SessionUser }) {
  const pathname = usePathname();
  const [profileOpen, setProfileOpen] = useState(false);

  // Every chat lives under /c/, so the Chat icon stays lit inside a thread.
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" || pathname.startsWith("/c/") : pathname.startsWith(href);

  const link = (href: string, label: string, icon: Destination["icon"]) => {
    const active = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        title={label}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        /*
         * The same element carries hover and selection, so the radius
         * animates between them: a rounded square under the pointer that
         * rounds off into a circle when the section becomes the current one.
         * Two elements could not do that — there would be nothing to
         * transition from.
         */
        className={`flex size-10 items-center justify-center transition-[background-color,border-radius,color] duration-200 ease-out ${
          active
            ? "bg-accent text-foreground rounded-full"
            : "text-muted hover:bg-accent hover:text-foreground rounded-xl"
        }`}
      >
        {/* Hugeicons' free set is stroke-only, so the active icon is the
            same path filled with its own colour. */}
        <HugeiconsIcon
          icon={icon}
          size={22}
          strokeWidth={1.8}
          fill={active ? "currentColor" : "none"}
        />
      </Link>
    );
  };

  return (
    <>
      {/*
        62px wide: the 56px the icons need, plus the shell's 6px gutter, which
        stops at the rail rather than being applied to it. Centring inside 56
        alone would sit every icon 3px left of the space it actually occupies.
        `py-1.5` is that same gutter, so the first icon's box lines up with the
        top edge of the cards.
      */}
      <nav
        aria-label="Sections"
        className="flex w-15.5 shrink-0 flex-col items-center gap-1 py-1.5"
      >
        {destinations.map(({ href, label, icon }) => link(href, label, icon))}

        <div className="flex-1" />

        {/* Settings sits with the account rather than with the sections: it
            is about this installation and this person, not a place the work
            happens. */}
        {link("/settings", "Settings", Settings01Icon)}

        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          title={`${user.name} · ${user.email}`}
          aria-label="Your account"
          aria-haspopup="dialog"
          className="hover:ring-border mt-1 rounded-full transition hover:ring-2"
        >
          <Avatar name={user.name} kind="person" image={user.image} size="size-8" />
        </button>
      </nav>

      <ProfileDialog user={user} open={profileOpen} onClose={() => setProfileOpen(false)} />
    </>
  );
}
