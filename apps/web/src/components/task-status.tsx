import {
  CalendarClock,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  Loader2,
} from "lucide-react";
import type { TaskStatus } from "@/lib/api";

/**
 * What state a task is in, as one glyph.
 *
 * A ticket list is read by scanning down the left edge, so the state has to
 * be legible before the words are. Colour alone would not do it — the icons
 * differ in shape too, which is what makes the list readable to anyone who
 * does not separate red from green.
 */

const STATES = {
  queued: { icon: CircleDashed, tint: "text-muted", label: "Queued" },
  running: { icon: Loader2, tint: "text-sky-500", label: "Running", spin: true },
  done: { icon: CircleCheck, tint: "text-emerald-500", label: "Done" },
  failed: { icon: CircleX, tint: "text-red-500", label: "Failed" },
  cancelled: { icon: CircleSlash, tint: "text-muted", label: "Cancelled" },
} as const satisfies Record<
  TaskStatus,
  { icon: typeof CircleCheck; tint: string; label: string; spin?: boolean }
>;

export function labelForStatus(status: TaskStatus) {
  return STATES[status].label;
}

export function TaskStatusIcon({
  status,
  className = "size-4",
}: {
  status: TaskStatus;
  className?: string;
}) {
  const state = STATES[status];
  const spin = "spin" in state && state.spin ? "animate-spin" : "";
  return (
    <state.icon
      aria-label={state.label}
      className={`${className} shrink-0 ${state.tint} ${spin}`}
      strokeWidth={2}
    />
  );
}

/** Schedules have no status of their own: they are a standing instruction. */
export function ScheduleIcon({ className = "size-4" }: { className?: string }) {
  return (
    <CalendarClock
      aria-label="Scheduled"
      className={`${className} shrink-0 text-violet-500`}
      strokeWidth={2}
    />
  );
}
