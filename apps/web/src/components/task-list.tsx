"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/avatar";
import { TaskDetailsPanel } from "@/components/task-details-panel";
import { SidePanel } from "@/components/side-panel";
import { ScheduleIcon, TaskStatusIcon } from "@/components/task-status";
import { formatWhen } from "@/lib/format";
import type { ScheduleSummary, TaskPage, TaskSummary } from "@/lib/api";

/**
 * Tasks as a ticket list.
 *
 * One line each, scanned down the left edge: state, then the short id, then
 * what it is, then who is doing it and when. Everything else — the brief,
 * the report, every tool the agent called — is a click away in the panel on
 * the right, because a list that tries to show all of that stops being a
 * list.
 */
export function TaskList({ page }: { page: TaskPage }) {
  const router = useRouter();
  /*
   * A link may name the task to open — the cards in a chat thread do. Seeded
   * from the URL rather than fetched into it, so arriving from a chat and
   * clicking a row behave the same way once you are here.
   */
  const linked = useSearchParams().get("task");
  const [openId, setOpenId] = useState<string | null>(linked);

  /*
   * Dates are formatted after mount. `Intl` resolves `undefined` to the
   * host's locale, and the server's is not the reader's.
   */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // A different filter is a different list; nothing selected in it yet,
  // unless the URL named one.
  useEffect(() => setOpenId(linked), [page.filter, linked]);

  /*
   * While anything is running, poll.
   *
   * A task has no socket of its own — it is not a conversation, and giving
   * every row one would mean a connection per sub-agent. Refreshing the
   * server component every few seconds is enough for work measured in
   * minutes, and it stops as soon as nothing is moving.
   */
  const busy = page.tasks.some((task) => task.status === "running" || task.status === "queued");
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [busy, router]);

  const scheduled = page.filter === "scheduled";
  const empty = scheduled ? page.schedules.length === 0 : page.tasks.length === 0;

  return (
    <>
      <section className="panel min-w-0 flex-1">
        <header className="flex h-14 shrink-0 items-center gap-2 px-5">
          <h1 className="text-sm font-medium">{titleFor(page.filter)}</h1>
          <span className="text-muted text-xs tabular-nums">
            {scheduled ? page.schedules.length : page.tasks.length}
          </span>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {empty ? (
            <p className="text-muted px-3 py-6 text-sm">{emptyFor(page.filter)}</p>
          ) : (
            <ul className="flex flex-col">
              {scheduled
                ? page.schedules.map((schedule) => (
                    <ScheduleRow
                      key={schedule.id}
                      schedule={schedule}
                      mounted={mounted}
                      selected={openId === schedule.id}
                      onOpen={() => setOpenId(schedule.id)}
                    />
                  ))
                : page.tasks.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      mounted={mounted}
                      selected={openId === task.id}
                      onOpen={() => setOpenId(task.id)}
                    />
                  ))}
            </ul>
          )}
        </div>
      </section>

      <SidePanel open={openId !== null} width={scheduled ? 24 : 27.5}>
        {openId && !scheduled ? (
          <TaskDetailsPanel
            taskId={openId}
            onClose={() => setOpenId(null)}
            onDeleted={() => {
              setOpenId(null);
              router.refresh();
            }}
          />
        ) : null}

        {openId && scheduled ? (
          <ScheduleDetailsPanel
            schedule={page.schedules.find((one) => one.id === openId)!}
            mounted={mounted}
            onClose={() => setOpenId(null)}
            onDeleted={() => {
              setOpenId(null);
              router.refresh();
            }}
          />
        ) : null}
      </SidePanel>
    </>
  );
}

function TaskRow({
  task,
  mounted,
  selected,
  onOpen,
}: {
  task: TaskSummary;
  mounted: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
          selected ? "bg-accent" : "hover:bg-accent/50"
        }`}
      >
        <TaskStatusIcon status={task.status} />
        {/* Fixed width and tabular figures, so the ids line up as a column. */}
        <span className="text-muted w-18 shrink-0 text-xs tabular-nums">{task.shortId}</span>
        <span className="min-w-0 flex-1 truncate text-sm">{task.description}</span>
        <Avatar
          name={task.agentTitle}
          kind="bot"
          image={null}
          shape={task.agentShape}
          colour={task.agentColour}
          size="size-5"
        />
        <span className="text-muted w-16 shrink-0 text-right text-xs tabular-nums">
          {mounted ? formatWhen(task.createdAt) : ""}
        </span>
      </button>
    </li>
  );
}

function ScheduleRow({
  schedule,
  mounted,
  selected,
  onOpen,
}: {
  schedule: ScheduleSummary;
  mounted: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
          selected ? "bg-accent" : "hover:bg-accent/50"
        }`}
      >
        <ScheduleIcon />
        <span className="text-muted w-18 shrink-0 text-xs tabular-nums">{schedule.shortId}</span>
        <span className="min-w-0 flex-1 truncate text-sm">{schedule.description}</span>
        <code className="text-muted bg-accent hidden rounded px-1.5 py-0.5 text-[11px] sm:inline">
          {schedule.cron}
        </code>
        <Avatar
          name={schedule.agentTitle}
          kind="bot"
          image={null}
          shape={schedule.agentShape}
          colour={schedule.agentColour}
          size="size-5"
        />
        <span className="text-muted w-16 shrink-0 text-right text-xs tabular-nums">
          {mounted && schedule.nextRunAt ? formatWhen(schedule.nextRunAt) : ""}
        </span>
      </button>
    </li>
  );
}

/**
 * A schedule has no log, so it gets a smaller panel of its own: what it runs,
 * when it next fires, and the way to stop it.
 */
function ScheduleDetailsPanel({
  schedule,
  mounted,
  onClose,
  onDeleted,
}: {
  schedule: ScheduleSummary;
  mounted: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    await fetch(`/api/tasks/schedules/${schedule.id}`, { method: "DELETE" });
    setBusy(false);
    onDeleted();
  }

  return (
    <aside className="panel w-full">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4">
        <ScheduleIcon />
        <h2 className="text-xs">{schedule.shortId}</h2>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          title="Close details"
          className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors"
        >
          ×
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <p className="text-sm font-medium">{schedule.description}</p>
        <dl className="mt-4 flex flex-col text-xs">
          <Fact label="Cron">
            <code>{schedule.cron}</code>
          </Fact>
          <Fact label="Next run">
            {mounted && schedule.nextRunAt ? formatWhen(schedule.nextRunAt) : "—"}
          </Fact>
          <Fact label="Last run">
            {mounted && schedule.lastRunAt ? formatWhen(schedule.lastRunAt) : "Never"}
          </Fact>
          <Fact label="Agent">{schedule.agentTitle}</Fact>
        </dl>

        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="mt-5 w-full rounded-xl px-3 py-2 text-sm transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
        >
          Stop this schedule
        </button>
      </div>
    </aside>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-border flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-muted shrink-0">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

function titleFor(filter: string) {
  return (
    {
      all: "All tasks",
      active: "In progress",
      done: "Done",
      failed: "Failed",
      scheduled: "Scheduled",
    }[filter] ?? "Tasks"
  );
}

function emptyFor(filter: string) {
  return (
    {
      all: "No tasks yet. Ask an agent to do something for you and it can set one up.",
      active: "Nothing running.",
      done: "Nothing finished yet.",
      failed: "Nothing has failed.",
      scheduled: "Nothing is scheduled. Ask an agent to run something regularly.",
    }[filter] ?? "Nothing here."
  );
}
