"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Banknote,
  Code,
  FileText,
  Globe,
  Handshake,
  Kanban,
  Layers,
  Mail,
  MessageCircle,
  Palette,
  Plug,
  Sparkles,
  Workflow,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CategoryState, IntegrationState } from "@/lib/api";

/**
 * The catalog's shelves.
 *
 * Every category, including the ones nothing sits on yet. That is
 * deliberate: a sidebar showing only what exists today would make five
 * integrations look like the finished product, and somebody hunting for
 * Slack would conclude it was never considered rather than that it is
 * coming. An empty shelf says "soon" and still opens, onto a page that names
 * what is going there.
 */

/** The catalog names an icon; this is where a name becomes a glyph. */
const GLYPHS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  mail: Mail,
  "message-circle": MessageCircle,
  "file-text": FileText,
  kanban: Kanban,
  code: Code,
  globe: Globe,
  handshake: Handshake,
  banknote: Banknote,
  palette: Palette,
  workflow: Workflow,
};

export function hrefForCategory(id: string | null) {
  return id ? `/apps?category=${id}` : "/apps";
}

export function IntegrationNav({
  integrations,
  categories,
}: {
  integrations: IntegrationState[];
  categories: CategoryState[];
}) {
  const open = useSearchParams().get("category");
  const connectedCount = integrations.filter((one) => one.connected).length;

  return (
    <aside className="panel w-84 shrink-0">
      <header className="flex h-14 shrink-0 items-center px-4">
        <h2 className="text-sm font-medium">Apps</h2>
      </header>

      <nav className="min-h-0 flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-0.5">
          <Row
            href={hrefForCategory(null)}
            icon={Layers}
            label="All apps"
            count={integrations.length}
            active={open === null}
          />
          <Row
            href="/apps?category=connected"
            icon={Plug}
            label="Connected"
            count={connectedCount}
            active={open === "connected"}
          />

          <li aria-hidden className="bg-border mx-3 my-2 h-px" />

          {categories.map((category) => (
            <Row
              key={category.id}
              href={hrefForCategory(category.id)}
              icon={GLYPHS[category.icon] ?? Layers}
              label={category.label}
              count={category.count}
              active={open === category.id}
            />
          ))}
        </ul>
      </nav>
    </aside>
  );
}

function Row({
  href,
  icon: Icon,
  label,
  count,
  active,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  count: number;
  active: boolean;
}) {
  // An empty shelf is still a link, and still says how empty it is.
  const empty = count === 0;

  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-3 rounded-2xl px-3 py-2 transition-colors ${
          active ? "bg-accent" : "hover:bg-accent/60"
        }`}
      >
        <Icon
          aria-hidden
          className={`size-4 shrink-0 ${active ? "" : "text-muted"}`}
          strokeWidth={1.75}
        />
        <span className={`min-w-0 flex-1 truncate text-sm ${empty ? "text-muted" : ""}`}>
          {label}
        </span>
        <span className="text-muted shrink-0 text-xs tabular-nums">{empty ? "Soon" : count}</span>
      </Link>
    </li>
  );
}
