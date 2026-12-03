/** Sizes and dates as a file manager shows them: short, and never precise. */

export function formatBytes(size: number): string {
  if (size === 0) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const THIS_YEAR = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const OLDER = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

/**
 * When something changed, at the resolution that is actually useful: the time
 * for today, the day for this year, the year for anything older.
 *
 * `now` is a parameter so this is a pure function of its inputs — a date
 * formatter that reads the clock cannot be tested and cannot be rendered on
 * a server without risking a different answer in the browser.
 */
export function formatWhen(at: number | null, now = Date.now()): string {
  if (at === null) return "—";

  const date = new Date(at);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return TIME.format(date);
  if (date.getFullYear() === today.getFullYear()) return THIS_YEAR.format(date);
  return OLDER.format(date);
}

/**
 * How long something took, at the precision worth reading.
 *
 * Milliseconds below a second, one decimal of seconds below a minute, and
 * minutes above that. A tool that took 1,432ms is "1.4s" — the extra digits
 * are noise in a log you are skimming.
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}
