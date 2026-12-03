import { BookText, Cloud, Puzzle } from "lucide-react";
import type { ComponentType } from "react";
import { FirecrawlMark, GmailMark, GoogleCalendarMark } from "@/components/integration-marks";

/**
 * An app's icon.
 *
 * Two kinds, and the difference is whether the thing has a mark of its own.
 *
 * A real logo sits on a white tile, which is how Gmail and Calendar are
 * specified and how every catalog shows them — both have white interior
 * strokes and neither reads on a dark surface. Everything else gets a lucide
 * glyph on a tint of its brand colour, which is honest about being a
 * stand-in rather than a bad trace of somebody's logo.
 */

type Mark =
  { brand: ComponentType<{ className?: string }> } | { glyph: typeof Cloud; tint: string };

const ICONS: Record<string, Mark> = {
  gmail: { brand: GmailMark },
  "google-calendar": { brand: GoogleCalendarMark },
  firecrawl: { brand: FirecrawlMark },
  "cloudflare-docs": { glyph: Cloud, tint: "bg-orange-500/15 text-orange-500" },
  deepwiki: { glyph: BookText, tint: "bg-violet-500/15 text-violet-500" },
};

export function IntegrationIcon({ id, className = "size-9" }: { id: string; className?: string }) {
  const icon = ICONS[id];

  if (icon && "brand" in icon) {
    return (
      <span
        className={`${className} grid shrink-0 place-items-center rounded-xl bg-white shadow-sm`}
      >
        <icon.brand className="size-5" />
      </span>
    );
  }

  const glyph = icon ?? { glyph: Puzzle, tint: "bg-accent text-muted" };
  return (
    <span
      aria-hidden
      className={`${className} ${glyph.tint} grid shrink-0 place-items-center rounded-xl`}
    >
      <glyph.glyph className="size-4.5" strokeWidth={1.75} />
    </span>
  );
}
