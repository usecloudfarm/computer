"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Bot, Download, FileText, House, Upload } from "lucide-react";
import { formatBytes } from "@/lib/format";
import type { DriveUsage } from "@/lib/api";
import type { LucideIcon } from "lucide-react";

/**
 * The drive's quick links.
 *
 * The same five places every account has, in the middle panel where the chat
 * list and the settings categories go — so the three sections of the app have
 * the same shape and the rail never has to explain which one you are in.
 *
 * Home is the first link rather than an implied parent you reach by climbing
 * the breadcrumb: `~` is a place, and the folders below it are the layout
 * rather than something the person arranged.
 */

type QuickLink = {
  /** Home-relative, matching the `path` every drive route takes. */
  path: string;
  label: string;
  icon: LucideIcon;
};

/**
 * No descriptions under the names. These five are the same five on every
 * account and the name of each says what it is — a line of explanation under
 * "Downloads" is a sentence nobody needs twice.
 */
const LINKS: QuickLink[] = [
  { path: "", label: "Home", icon: House },
  { path: "Documents", label: "Documents", icon: FileText },
  { path: "Downloads", label: "Downloads", icon: Download },
  { path: "Uploads", label: "Uploads", icon: Upload },
  { path: ".agents", label: "Agents", icon: Bot },
];

export function hrefFor(path: string) {
  return path ? `/files?path=${encodeURIComponent(path)}` : "/files";
}

export function DriveNav({ usage }: { usage: DriveUsage | null }) {
  const open = useSearchParams().get("path") ?? "";

  return (
    <aside className="panel w-84 shrink-0">
      <header className="flex h-14 shrink-0 items-center px-4">
        <h2 className="text-sm font-medium">Files</h2>
      </header>

      <nav className="min-h-0 flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-0.5">
          {LINKS.map((link) => {
            // Home would otherwise be highlighted everywhere, since every
            // path is inside it.
            const active = link.path
              ? open === link.path || open.startsWith(`${link.path}/`)
              : open === "";
            return (
              <li key={link.path || "~"}>
                <Link
                  href={hrefFor(link.path)}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
                    active ? "bg-accent" : "hover:bg-accent/60"
                  }`}
                >
                  <link.icon
                    aria-hidden
                    className={`size-4 shrink-0 ${active ? "" : "text-muted"}`}
                    strokeWidth={1.75}
                  />
                  <span className="truncate text-sm">{link.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {usage ? <Meter usage={usage} /> : null}
    </aside>
  );
}

/**
 * How full the drive is.
 *
 * At the foot of the sidebar, where the storage line sits in Finder and in
 * Drive — it is the kind of thing you want to be able to find rather than to
 * be told, so it is out of the way until you look for it.
 *
 * The bar turns amber and then red as it fills. A quota you only find out
 * about when an upload fails is a quota that has already cost somebody their
 * upload.
 */
function Meter({ usage }: { usage: DriveUsage }) {
  const share = usage.limit > 0 ? Math.min(usage.used / usage.limit, 1) : 0;
  // A drive with something in it never reads as an empty bar: a sliver is
  // the honest picture of "some, but not much".
  const width = usage.used > 0 ? Math.max(share * 100, 1.5) : 0;
  const tone = share > 0.9 ? "bg-red-500" : share > 0.75 ? "bg-amber-500" : "bg-sky-500";

  return (
    <div className="border-border shrink-0 border-t px-4 py-3">
      <div
        role="meter"
        aria-label="Storage used"
        aria-valuenow={usage.used}
        aria-valuemin={0}
        aria-valuemax={usage.limit}
        aria-valuetext={`${formatBytes(usage.used)} of ${formatBytes(usage.limit)}`}
        className="bg-accent h-1.5 overflow-hidden rounded-full"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${tone}`}
          style={{ width: `${width}%` }}
        />
      </div>
      <p className="text-muted mt-2 text-xs">
        {usage.used === 0
          ? `Nothing stored yet — ${formatBytes(usage.limit)} available`
          : `${formatBytes(usage.used)} of ${formatBytes(usage.limit)} used`}
      </p>
    </div>
  );
}
