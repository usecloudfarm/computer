"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Loader2, Trash2, X } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { ConfirmDialog } from "@/components/dialogs";
import { labelForStatus, TaskStatusIcon } from "@/components/task-status";
import { formatDuration, formatWhen } from "@/lib/format";
import type { TaskDetail, TaskEvent } from "@/lib/api";

/**
 * One task, in full: the brief it was given, the report it came back with,
 * and every step in between.
 *
 * Fetched here rather than handed down from the list, because this is the
 * one thing that wakes the sub-agent — the list shows a hundred rows from
 * the index, and opening a page should not wake a hundred objects.
 */
export function TaskDetailsPanel({
  taskId,
  onClose,
  onDeleted,
}: {
  taskId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const running = detail?.task.status === "running" || detail?.task.status === "queued";

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const response = await fetch(`/api/tasks/${taskId}`);
      if (cancelled) return;
      if (!response.ok) {
        setFailed(true);
        return;
      }
      setDetail((await response.json()) as TaskDetail);
    }

    setDetail(null);
    setFailed(false);
    void load();

    // A task in flight grows a log as you watch it.
    const timer = setInterval(() => void load(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [taskId]);

  // Stop polling once it has settled.
  useEffect(() => {
    if (detail && !running) setDetail((current) => current);
  }, [detail, running]);

  async function remove() {
    setBusy(true);
    await fetch(`/api/tasks/${taskId}`, { method: "DELETE" });
    setBusy(false);
    onDeleted();
  }

  return (
    <aside id="task-details" className="panel w-full">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4">
        {detail ? <TaskStatusIcon status={detail.task.status} /> : null}
        <h2 className="text-xs">{detail?.task.shortId ?? "…"}</h2>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setConfirming(true)}
          title="Delete task"
          aria-label="Delete task"
          className="text-muted flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-red-500/10 hover:text-red-500"
        >
          <Trash2 className="size-4" strokeWidth={1.75} />
        </button>
        <span className="bg-border mx-1.5 h-5 w-px shrink-0" aria-hidden />
        <button
          type="button"
          onClick={onClose}
          title="Close details"
          aria-label="Close details"
          className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {failed ? (
          <p className="text-muted py-6 text-sm">That task could not be loaded.</p>
        ) : !detail ? (
          <p className="text-muted flex items-center gap-2 py-6 text-sm">
            <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> Loading…
          </p>
        ) : (
          <>
            <p className="text-sm font-medium">{detail.task.description}</p>

            <div className="text-muted mt-2 flex items-center gap-2 text-xs">
              <Avatar
                name={detail.task.agentTitle}
                kind="bot"
                image={null}
                shape={detail.task.agentShape}
                colour={detail.task.agentColour}
                size="size-4"
              />
              <span>{detail.task.agentTitle}</span>
              <span>·</span>
              <span>{labelForStatus(detail.task.status)}</span>
              <span>·</span>
              <span>{formatWhen(detail.task.createdAt)}</span>
            </div>

            <Section title="Brief">
              <p className="text-muted text-xs whitespace-pre-wrap">{detail.task.instructions}</p>
            </Section>

            {detail.task.outcome ? (
              <Section title="Report">
                <p className="text-sm whitespace-pre-wrap">{detail.task.outcome}</p>
              </Section>
            ) : null}

            <Section title={`Log${detail.events.length ? ` · ${detail.events.length}` : ""}`}>
              {detail.events.length === 0 ? (
                <p className="text-muted text-xs">
                  {running ? "Waiting for the first step…" : "Nothing was recorded."}
                </p>
              ) : (
                <ol className="flex flex-col gap-1.5">
                  {groupEvents(detail.events).map((group) =>
                    group.kind === "message" ? (
                      <MessageEntry key={group.event.id} event={group.event} />
                    ) : (
                      <ToolGroup key={group.events[0]!.id} events={group.events} />
                    ),
                  )}
                </ol>
              )}
            </Section>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        title="Delete task?"
        body={
          <>
            <span className="text-foreground">{detail?.task.description ?? "This task"}</span> and
            its whole log will be deleted. This cannot be undone.
          </>
        }
        busy={busy}
        error={null}
        onConfirm={() => void remove()}
        onClose={() => setConfirming(false)}
      />
    </aside>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="text-muted mb-2 text-[11px] font-medium tracking-wide uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Runs of tool calls, as one item each.
 *
 * A task's log is mostly tools — a dozen reads between two sentences — and
 * one row per call buries the two sentences that say what happened. Grouping
 * the runs puts the shape of the task back: said something, did eleven
 * things, said something else.
 */
type LogGroup = { kind: "message"; event: TaskEvent } | { kind: "tools"; events: TaskEvent[] };

export function groupEvents(events: TaskEvent[]): LogGroup[] {
  const groups: LogGroup[] = [];
  for (const event of events) {
    if (event.kind === "message") {
      groups.push({ kind: "message", event });
      continue;
    }
    const last = groups.at(-1);
    if (last?.kind === "tools") last.events.push(event);
    else groups.push({ kind: "tools", events: [event] });
  }
  return groups;
}

function MessageEntry({ event }: { event: TaskEvent }) {
  return (
    <li
      className={`rounded-xl px-3 py-2 text-xs whitespace-pre-wrap ${
        event.role === "user" ? "bg-accent/60" : "bg-accent"
      }`}
    >
      <span className="text-muted mb-1 block text-[11px]">
        {event.role === "user" ? "Brief" : "Agent"}
      </span>
      {event.text}
    </li>
  );
}

/** `3 tool calls, 1 failed` — and nothing else until you ask. */
function summarise(events: TaskEvent[]) {
  const failed = events.filter((event) => event.tool?.failed).length;
  const calls = `${events.length} tool call${events.length === 1 ? "" : "s"}`;
  return failed > 0 ? `${calls}, ${failed} failed` : calls;
}

function ToolGroup({ events }: { events: TaskEvent[] }) {
  const [open, setOpen] = useState(false);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="text-muted hover:text-foreground flex items-center gap-1.5 py-0.5 text-xs transition-colors"
      >
        {summarise(events)}
        <ChevronRight
          aria-hidden
          className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
          strokeWidth={2}
        />
      </button>

      {/*
        No backgrounds and no borders in here: the group is already set off
        by its own line, and boxing each call inside a box inside a panel is
        three frames around one name.
      */}
      {open ? (
        <ol className="mt-1 flex flex-col gap-0.5 pl-1">
          {events.map((event) => (
            <ToolEntry key={event.id} event={event} />
          ))}
        </ol>
      ) : null}
    </li>
  );
}

/** One call: its name, opening to what it was given and what came back. */
function ToolEntry({ event }: { event: TaskEvent }) {
  const [open, setOpen] = useState(false);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="hover:text-foreground flex w-full items-center gap-1.5 py-1 text-left transition-colors"
      >
        <ChevronRight
          aria-hidden
          className={`text-muted size-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
          strokeWidth={2}
        />
        <code className="min-w-0 flex-1 truncate text-xs">{event.tool?.name}</code>
        {event.tool?.failed ? (
          <span className="shrink-0 text-[11px] text-red-500">failed</span>
        ) : null}
        {/*
          How long it ran, on the right. Tabular figures so the column reads
          straight down when several calls are open at once.
        */}
        {event.tool?.durationMs !== null && event.tool?.durationMs !== undefined ? (
          <span className="text-muted shrink-0 text-[11px] tabular-nums">
            {formatDuration(event.tool.durationMs)}
          </span>
        ) : null}
      </button>

      {open && event.tool ? (
        <div className="pb-1 pl-4.5">
          <Field label="Called with" value={event.tool.input || "(nothing)"} />
          <Field label="Returned" value={event.tool.output || "(nothing)"} />
        </div>
      ) : null}
    </li>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 last:mb-0">
      <span className="text-muted mb-1 block text-[11px]">{label}</span>
      <pre className="bg-accent/60 max-h-48 overflow-auto rounded-lg p-2 font-mono text-[11px] whitespace-pre-wrap">
        {value}
      </pre>
    </div>
  );
}
