"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plug, Sparkles, UserRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";

type Category = {
  href: string;
  label: string;
  icon: LucideIcon;
};

/**
 * No descriptions under the names, the same as the drive's quick links.
 *
 * There are three of them and each is one word people already know; a line
 * of explanation under "Account" is a sentence nobody needs twice. The icon
 * does the work the hint was doing, in a fraction of the height.
 */
const CATEGORIES: Category[] = [
  { href: "/settings/models", label: "Models", icon: Sparkles },
  { href: "/settings/connections", label: "Connected accounts", icon: Plug },
  { href: "/settings/account", label: "Account", icon: UserRound },
];

/**
 * The middle panel for the Settings section, the way the chat list is the
 * middle panel for Chat and the quick links are for Files. Same card, same
 * row shape — a reader moving between the three sections should see one
 * component, not three.
 */
export function SettingsNav() {
  const pathname = usePathname();

  return (
    <aside className="panel w-84 shrink-0">
      <header className="flex h-14 shrink-0 items-center px-4">
        <h2 className="text-sm font-medium">Settings</h2>
      </header>

      <nav className="min-h-0 flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-0.5">
          {CATEGORIES.map((category) => {
            const active = pathname.startsWith(category.href);
            return (
              <li key={category.href}>
                <Link
                  href={category.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
                    active ? "bg-accent" : "hover:bg-accent/60"
                  }`}
                >
                  <category.icon
                    aria-hidden
                    className={`size-4 shrink-0 ${active ? "" : "text-muted"}`}
                    strokeWidth={1.75}
                  />
                  <span className="truncate text-sm">{category.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
