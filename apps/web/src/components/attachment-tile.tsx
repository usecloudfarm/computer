import Link from "next/link";
import { X } from "lucide-react";
import { badgeOf, isImage } from "@/components/file-icon";

/**
 * A file sent with a message.
 *
 * A square and a name, not a pill. The square is the thing you recognise
 * across a thread — a picture when the file is one, and otherwise the
 * extension in the colour of its family, which says `CSV` or `PDF` in three
 * characters where a generic document glyph says nothing. The name is beside
 * it because the path is what the agent is given, and a tile you cannot
 * identify is not a preview.
 *
 * The same component in both places it appears: the composer, where it has a
 * remove button, and above a sent message, where it is a download link. One
 * tile, so what you attached and what you sent look like the same object.
 */

const SQUARE = "size-9 shrink-0 overflow-hidden rounded-lg";

export function AttachmentTile({
  path,
  onRemove,
}: {
  /** Home-relative, as the drive and the agent both know it. */
  path: string;
  onRemove?: () => void;
}) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const badge = badgeOf(name);

  const square = isImage(name) ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/drive/content?path=${encodeURIComponent(path)}&inline`}
      alt=""
      className={`${SQUARE} bg-accent object-cover`}
    />
  ) : (
    <span
      aria-hidden
      className={`${SQUARE} grid place-items-center text-[10px] font-semibold tracking-wide ${badge.classes}`}
    >
      {badge.label}
    </span>
  );

  const label = (
    <>
      {square}
      <span className="min-w-0 flex-1 truncate text-xs" title={`~/${path}`}>
        {name}
      </span>
    </>
  );

  // The draft version. Not a link: the file is in the drive already, but
  // while you are still writing the message the thing you want from the tile
  // is to be able to take it back off.
  if (onRemove) {
    return (
      <span className="border-border bg-card/60 flex max-w-64 items-center gap-2.5 rounded-xl border p-1.5">
        {label}
        <button
          type="button"
          onClick={onRemove}
          title={`Remove ${name}`}
          aria-label={`Remove ${name}`}
          className="text-muted hover:bg-accent hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded-md transition-colors"
        >
          <X className="size-3" strokeWidth={2} />
        </button>
      </span>
    );
  }

  return (
    <Link
      href={`/api/drive/content?path=${encodeURIComponent(path)}`}
      prefetch={false}
      title={`~/${path}`}
      className="border-border bg-card/60 hover:bg-accent flex max-w-64 items-center gap-2.5 rounded-xl border p-1.5 pr-3 transition-colors"
    >
      {label}
    </Link>
  );
}
