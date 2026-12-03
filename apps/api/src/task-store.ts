import { and, desc, eq, inArray } from "drizzle-orm";
import { getDatabase } from "./db/index.js";
import { tasks, taskSchedules } from "./db/schema.js";
import type { Database } from "./db/index.js";
import type { Chat, Task, TaskSchedule, TaskStatus } from "./db/schema.js";
import type { Bindings } from "./env.js";

/**
 * Reading and writing tasks.
 *
 * Both the HTTP API and the agents' own tools go through here, so there is
 * one place that knows what a task row looks like and one place that decides
 * what a person is allowed to see. Every function takes a `userId` and uses
 * it in the predicate rather than checking after the read, so there is no
 * window in which somebody else's task is loaded and then rejected.
 */

/**
 * The id a person sees. Derived rather than stored: it is a prefix of the
 * row's own id, so it is unique for free and a counter column — which would
 * need a transaction to allocate — never has to exist.
 */
export function shortIdOf(id: string): string {
  return `T-${id.replaceAll("-", "").slice(0, 5).toUpperCase()}`;
}

/** What the browser is given for one row of the task list. */
export type TaskSummary = {
  id: string;
  shortId: string;
  description: string;
  status: TaskStatus;
  agentId: string;
  agentTitle: string;
  agentShape: number | null;
  agentColour: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
};

/** A schedule, shaped like a task row so one list can show both. */
export type ScheduleSummary = {
  id: string;
  shortId: string;
  description: string;
  cron: string;
  agentId: string;
  agentTitle: string;
  agentShape: number | null;
  agentColour: number | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  createdAt: number;
};

export function summarise(task: Task): TaskSummary {
  return {
    id: task.id,
    shortId: shortIdOf(task.id),
    description: task.description,
    status: task.status,
    agentId: task.agentId,
    agentTitle: task.agentTitle,
    agentShape: task.agentShape,
    agentColour: task.agentColour,
    createdAt: task.createdAt.getTime(),
    startedAt: task.startedAt?.getTime() ?? null,
    finishedAt: task.finishedAt?.getTime() ?? null,
  };
}

export function summariseSchedule(schedule: TaskSchedule): ScheduleSummary {
  return {
    id: schedule.id,
    shortId: shortIdOf(schedule.id),
    description: schedule.description,
    cron: schedule.cron,
    agentId: schedule.agentId,
    agentTitle: schedule.agentTitle,
    agentShape: schedule.agentShape,
    agentColour: schedule.agentColour,
    nextRunAt: schedule.nextRunAt?.getTime() ?? null,
    lastRunAt: schedule.lastRunAt?.getTime() ?? null,
    createdAt: schedule.createdAt.getTime(),
  };
}

/** The face a task wears: whoever asked for it. */
export type TaskAgent = Pick<Chat, "id" | "title" | "avatarShape" | "avatarColour">;

export async function createTask(
  env: Bindings,
  input: {
    userId: string;
    agent: TaskAgent;
    description: string;
    instructions: string;
    scheduleId?: string;
  },
): Promise<Task> {
  const now = new Date();
  const [task] = await getDatabase(env.DB)
    .insert(tasks)
    .values({
      id: crypto.randomUUID(),
      userId: input.userId,
      agentId: input.agent.id,
      agentTitle: input.agent.title,
      agentShape: input.agent.avatarShape,
      agentColour: input.agent.avatarColour,
      scheduleId: input.scheduleId ?? null,
      description: input.description,
      instructions: input.instructions,
      status: "queued",
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      outcome: null,
    })
    .returning();
  return task!;
}

/**
 * The statuses each filter in the sidebar stands for.
 *
 * "In progress" covers queued as well as running: from outside, a task that
 * has been asked for and has not finished is one thing, and splitting it
 * would give the list a state that exists only for a second or two.
 */
export const TASK_FILTERS = {
  active: ["queued", "running"],
  done: ["done"],
  failed: ["failed", "cancelled"],
} as const satisfies Record<string, readonly TaskStatus[]>;

export type TaskFilter = keyof typeof TASK_FILTERS;

export function isTaskFilter(value: string): value is TaskFilter {
  return value in TASK_FILTERS;
}

export async function listTasks(
  db: Database,
  userId: string,
  filter?: TaskFilter,
): Promise<Task[]> {
  const scope = filter
    ? and(eq(tasks.userId, userId), inArray(tasks.status, [...TASK_FILTERS[filter]]))
    : eq(tasks.userId, userId);

  return await db.select().from(tasks).where(scope).orderBy(desc(tasks.createdAt)).limit(200);
}

export async function countsByFilter(
  db: Database,
  userId: string,
): Promise<Record<TaskFilter | "scheduled", number>> {
  const rows = await db.select().from(tasks).where(eq(tasks.userId, userId)).limit(1000);
  const schedules = await db
    .select()
    .from(taskSchedules)
    .where(eq(taskSchedules.userId, userId))
    .limit(1000);

  const counts = { active: 0, done: 0, failed: 0, scheduled: schedules.length };
  for (const row of rows) {
    for (const [filter, statuses] of Object.entries(TASK_FILTERS)) {
      if ((statuses as readonly string[]).includes(row.status)) {
        counts[filter as TaskFilter] += 1;
      }
    }
  }
  return counts;
}

export async function ownedTask(db: Database, taskId: string, userId: string) {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);
  return task;
}

/**
 * Record what became of a run.
 *
 * Called by the sub-agent itself as it starts and finishes, which is why it
 * takes an `env` rather than a `Database` — a Durable Object has the binding,
 * not the handle.
 */
export async function markTask(
  env: Bindings,
  taskId: string,
  patch: { status: TaskStatus; outcome?: string | null },
): Promise<void> {
  const now = new Date();
  const timing =
    patch.status === "running"
      ? { startedAt: now }
      : patch.status === "queued"
        ? {}
        : { finishedAt: now };

  await getDatabase(env.DB)
    .update(tasks)
    .set({
      status: patch.status,
      ...(patch.outcome === undefined ? {} : { outcome: patch.outcome }),
      ...timing,
    })
    .where(eq(tasks.id, taskId));
}

export async function listSchedules(db: Database, userId: string): Promise<TaskSchedule[]> {
  return await db
    .select()
    .from(taskSchedules)
    .where(eq(taskSchedules.userId, userId))
    .orderBy(desc(taskSchedules.createdAt))
    .limit(200);
}

export async function ownedSchedule(db: Database, scheduleId: string, userId: string) {
  const [schedule] = await db
    .select()
    .from(taskSchedules)
    .where(and(eq(taskSchedules.id, scheduleId), eq(taskSchedules.userId, userId)))
    .limit(1);
  return schedule;
}

/**
 * A schedule by id alone, with no user to check it against.
 *
 * Every other read here takes a `userId` and puts it in the predicate. This
 * one cannot: it is called from an alarm, where the id came out of the
 * scheduler's own payload rather than from anybody's request, and there is
 * no session to scope it to. The row's own `userId` is then what the run
 * acts as — which is why this is the only function here that returns one
 * unscoped, and why nothing reachable from a request may call it.
 */
export async function scheduleById(env: Bindings, scheduleId: string) {
  const [schedule] = await getDatabase(env.DB)
    .select()
    .from(taskSchedules)
    .where(eq(taskSchedules.id, scheduleId))
    .limit(1);
  return schedule;
}

export async function createSchedule(
  env: Bindings,
  input: {
    id: string;
    userId: string;
    agent: TaskAgent;
    cron: string;
    description: string;
    instructions: string;
    scheduleRef: string | null;
    nextRunAt: Date | null;
  },
): Promise<TaskSchedule> {
  const [schedule] = await getDatabase(env.DB)
    .insert(taskSchedules)
    .values({
      id: input.id,
      userId: input.userId,
      agentId: input.agent.id,
      agentTitle: input.agent.title,
      agentShape: input.agent.avatarShape,
      agentColour: input.agent.avatarColour,
      cron: input.cron,
      description: input.description,
      instructions: input.instructions,
      scheduleRef: input.scheduleRef,
      nextRunAt: input.nextRunAt,
      lastRunAt: null,
      createdAt: new Date(),
    })
    .returning();
  return schedule!;
}

/**
 * Remove a task, and the sub-agent that ran it.
 *
 * The transcript lives in that object, so dropping only the row would leave
 * a log nobody can reach — the same leak a deleted chat used to have.
 */
export async function deleteTask(env: Bindings, task: Task): Promise<void> {
  try {
    await env.TASK_AGENT.get(env.TASK_AGENT.idFromName(task.id)).destroy();
  } catch (error) {
    console.error(`Could not clear the sub-agent for task ${task.id}`, error);
  }
  await getDatabase(env.DB).delete(tasks).where(eq(tasks.id, task.id));
}

/** Remove a schedule. The runs it already made are history and stay. */
export async function deleteSchedule(env: Bindings, scheduleId: string): Promise<void> {
  await getDatabase(env.DB).delete(taskSchedules).where(eq(taskSchedules.id, scheduleId));
}

export async function touchSchedule(
  env: Bindings,
  scheduleId: string,
  patch: { lastRunAt?: Date; nextRunAt?: Date | null },
): Promise<void> {
  await getDatabase(env.DB)
    .update(taskSchedules)
    .set(patch)
    .where(eq(taskSchedules.id, scheduleId));
}
