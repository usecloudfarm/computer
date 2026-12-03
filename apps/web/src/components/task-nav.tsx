"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarClock, CircleCheck, CircleDashed, CircleX, Layers } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TaskCounts } from "@/lib/api";

/**
 * The task filters.
 *
 * The same middle panel as the chat list and the drive's quick links, so
 * the three sections of the app have one shape. Each row carries its count,
 * because the useful question about failed tasks is usually "are there any"
 * rather than "which" — and a zero is worth seeing too.
 */

type Filter = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Which count to show. "all" has none of its own. */
  count?: keyof TaskCounts;
};

const FILTERS: Filter[] = [
  { key: "all", label: "All", icon: Layers },
  { key: "active", label: "In progress", icon: CircleDashed, count: "active" },
  { key: "done", label: "Done", icon: CircleCheck, count: "done" },
  { key: "failed", label: "Failed", icon: CircleX, count: "failed" },
  { key: "scheduled", label: "Scheduled", icon: CalendarClock, count: "scheduled" },
];

export function hrefForFilter(key: string) {
  return key === "all" ? "/tasks" : `/tasks?filter=${key}`;
}

export function TaskNav({ counts }: { counts: TaskCounts }) {
  const open = useSearchParams().get("filter") ?? "all";

  return (
    <aside className="panel w-84 shrink-0">
      <header className="flex h-14 shrink-0 items-center px-4">
        <h2 className="text-sm font-medium">Tasks</h2>
      </header>

      <nav className="min-h-0 flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-0.5">
          {FILTERS.map((filter) => {
            const active = open === filter.key;
            const count = filter.count ? counts[filter.count] : null;
            return (
              <li key={filter.key}>
                <Link
                  href={hrefForFilter(filter.key)}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
                    active ? "bg-accent" : "hover:bg-accent/60"
                  }`}
                >
                  <filter.icon
                    aria-hidden
                    className={`size-4 shrink-0 ${active ? "" : "text-muted"}`}
                    strokeWidth={1.75}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{filter.label}</span>
                  {count !== null ? (
                    <span className="text-muted text-xs tabular-nums">{count}</span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
