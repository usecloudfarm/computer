import { Reply } from "lucide-react";

/**
 * The message being answered, in one line.
 *
 * Shown above the composer while you write, and above the sent message
 * afterwards, so a reply still says what it is replying to once it is part
 * of the thread.
 */
export function ReplyChip({
  excerpt,
  onClear,
  className = "",
}: {
  excerpt: string;
  onClear?: () => void;
  className?: string;
}) {
  return (
    <span
      className={`border-border text-muted inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${className}`}
    >
      <Reply className="size-3 shrink-0" strokeWidth={2} />
      <span className="truncate">{excerpt}</span>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          title="Cancel reply"
          aria-label="Cancel reply"
          className="hover:text-foreground -mr-1 shrink-0 px-1 transition-colors"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}
