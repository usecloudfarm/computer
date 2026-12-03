import { obj, opt, str } from "@earendil-works/pi-schema";
import { getDatabase } from "./db/index.js";
import {
  createSchedule,
  createTask,
  deleteSchedule,
  deleteTask,
  isTaskFilter,
  listSchedules,
  listTasks,
  ownedSchedule,
  ownedTask,
  shortIdOf,
  type TaskAgent as TaskAgentFace,
} from "./task-store.js";
import type { AgentConfig } from "./agent.js";
import type { Bindings } from "./env.js";
import type { ToolNamespace } from "@earendil-works/pi-durable";

/**
 * Tasks, as the agent sees them.
 *
 * An agent can hand work to itself: a task is the same agent, with the same
 * soul, running one goal on its own in its own thread. That is what makes
 * "do this every morning" something an agent can actually agree to rather
 * than something it has to apologise for not being able to do.
 *
 * Four tools, grouped under one namespace so code mode lists them together:
 * create one now, schedule one on a cron, list what there is, delete one.
 * Nothing here runs the task — `launch` does that, and it is supplied by the
 * object that owns the model key, because a sub-agent needs one to think.
 */

/** What the tools need from the agent that installed them. */
export type TaskContext = {
  env: Bindings;
  userId: string;
  /** The chat this agent is, and the face its tasks will wear. */
  agent: TaskAgentFace;
  /** The parent's own Pi instructions and soul, handed to every sub-agent. */
  instructions: string;
  soul: string | null;
  config: AgentConfig;
};

export type TaskLauncher = {
  /** Start a task now. Returns once it has begun, not once it is done. */
  run: (context: TaskContext, taskId: string, description: string, goal: string) => Promise<void>;
  /** Register a cron alarm on this agent, returning the scheduler's id for it. */
  schedule: (cron: string, scheduleId: string) => Promise<{ ref: string; nextRunAt: Date | null }>;
  /** Drop a cron alarm. */
  unschedule: (ref: string) => Promise<void>;
};

/**
 * Tasks as an app, not as four tools bolted to the agent.
 *
 * One namespace, four verbs, found the same way the connected apps are:
 * registered `deferred` and loaded by `tool_search`. The names are
 * `task_create` and so on rather than `task.create` because a dot is not a
 * legal tool name — the model API refuses it, and code mode would rewrite
 * it to an underscore anyway. The namespace is what carries the grouping
 * the dot was reaching for: scripts see them under `## task`.
 *
 * The section below still says tasks exist and what they are for, because
 * deferring the tools hides the tools, not the idea. An agent that does not
 * know it can offload will not go looking for a way to.
 */
export const TASKS_NAMESPACE: ToolNamespace = {
  name: "task",
  description: "Work you carry out on your own: start one now, or on a schedule.",
  instructions: [
    "A task is you, running one goal in a thread of your own, with nobody to",
    "answer you. Write `instructions` as a brief to a capable colleague who",
    "has no memory of this conversation: what to do, what counts as done, and",
    "where to put the result. Everything the task needs must be in it.",
    "",
    "`description` is one line for the list of work the person can look at if",
    "they want to. Say what the work achieves, not that it is a task. It is a",
    "label on a dashboard, never something to read out in conversation.",
    "",
    "Schedules take a five-field cron, in UTC: minute hour day month weekday.",
    "`0 7 * * 1` is 07:00 UTC every Monday.",
    "",
    "A task has the shared drive and knows the current time. It does not have",
    "your private files — SOUL.md, MEMORY.md and your notes are yours, in this",
    "conversation, and a task cannot reach them. Do not write a brief that",
    "tells it to read your soul, your memory or your notes: those are not",
    "its to see. Put what it needs to know in the brief instead.",
  ].join("\n"),
};

const Create = obj({
  description: str({ description: "One line for the task list." }),
  instructions: str({ description: "The full brief for the sub-agent that will do this." }),
});

const Schedule = obj({
  cron: str({ description: "Five-field cron in UTC: minute hour day month weekday." }),
  description: str({ description: "One line for the task list." }),
  instructions: str({ description: "The full brief, run afresh on every firing." }),
});

const List = obj({
  filter: opt(str({ description: "One of active, done, failed, scheduled. Omit for all." })),
});

const Identify = obj({ id: str({ description: "A task or schedule id, long or short." }) });

function text(value: string) {
  return { output: [{ type: "text" as const, text: value }] };
}

function failure(value: string) {
  return { output: [{ type: "text" as const, text: value }], isError: true };
}

/**
 * A five-field cron, checked well enough to refuse nonsense.
 *
 * Not a parser: the scheduler owns the real one, and duplicating it here
 * would be two implementations to disagree. This is only so the agent is
 * told "that is not a cron" at the moment it writes one, rather than having
 * a schedule accepted and then silently never fire.
 */
const CRON_FIELD = /^(\*|(\d+|\*)(\/\d+)?(-\d+)?)(,(\d+|\*)(\/\d+)?(-\d+)?)*$/;

export function looksLikeCron(value: string): boolean {
  const fields = value.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => CRON_FIELD.test(field));
}

export function taskTools(context: () => TaskContext | null, launcher: TaskLauncher) {
  /** Every tool starts the same way: is there an account to act for? */
  function ready(): TaskContext | { error: string } {
    const current = context();
    return current ?? { error: "Tasks are not available on this run." };
  }

  const createNow = {
    name: "task_create",
    deferred: true as const,
    description:
      "Start a task now. It runs as you, in its own thread, with no way to ask the person anything — so put everything it needs in `instructions`. Returns immediately; the task finishes in its own time and the person watches it on the Tasks page.",
    parameters: Create,
    // A task is work in the world. Rerunning a cut-off call would run it twice.
    replay: "unsafe" as const,
    async execute({ description, instructions }: { description: string; instructions: string }) {
      const current = ready();
      if ("error" in current) return failure(current.error);

      const task = await createTask(current.env, {
        userId: current.userId,
        agent: current.agent,
        description,
        instructions,
      });
      await launcher.run(current, task.id, description, instructions);

      return text(
        `Started ${shortIdOf(task.id)}: ${description}. It is running now; tell the person they can follow it on the Tasks page.`,
      );
    },
  };

  const scheduleIt = {
    name: "task_schedule",
    deferred: true as const,
    description:
      "Run a task on a repeating schedule. Takes a five-field cron in UTC, a one-line description, and the full brief, which is run afresh on every firing. Use this for anything the person asks for regularly; use task_create for one-offs.",
    parameters: Schedule,
    replay: "unsafe" as const,
    async execute({
      cron,
      description,
      instructions,
    }: {
      cron: string;
      description: string;
      instructions: string;
    }) {
      const current = ready();
      if ("error" in current) return failure(current.error);
      if (!looksLikeCron(cron)) {
        return failure(
          `${cron} is not a five-field cron. Minute hour day month weekday, for example "0 7 * * 1".`,
        );
      }

      const scheduleId = crypto.randomUUID();
      let registered: { ref: string; nextRunAt: Date | null };
      try {
        registered = await launcher.schedule(cron, scheduleId);
      } catch (error) {
        return failure(
          `That schedule was refused: ${error instanceof Error ? error.message : "bad cron"}.`,
        );
      }

      await createSchedule(current.env, {
        id: scheduleId,
        userId: current.userId,
        agent: current.agent,
        cron,
        description,
        instructions,
        scheduleRef: registered.ref,
        nextRunAt: registered.nextRunAt,
      });

      return text(
        `Scheduled ${shortIdOf(scheduleId)}: ${description}, on \`${cron}\`${
          registered.nextRunAt ? `, next at ${registered.nextRunAt.toISOString()}` : ""
        }.`,
      );
    },
  };

  const listThem = {
    name: "task_list",
    deferred: true as const,
    description:
      "List tasks on this account: all of them, or one of active, done, failed, scheduled. Check here before creating something that may already exist.",
    parameters: List,
    replay: "safe" as const,
    async execute({ filter }: { filter?: string }) {
      const current = ready();
      if ("error" in current) return failure(current.error);
      const db = getDatabase(current.env.DB);

      if (filter === "scheduled") {
        const rows = await listSchedules(db, current.userId);
        if (rows.length === 0) return text("Nothing is scheduled.");
        return text(
          rows.map((row) => `${shortIdOf(row.id)}  [${row.cron}]  ${row.description}`).join("\n"),
        );
      }

      if (filter !== undefined && !isTaskFilter(filter)) {
        return failure(`${filter} is not a filter. Use active, done, failed or scheduled.`);
      }

      const rows = await listTasks(db, current.userId, filter);
      if (rows.length === 0) return text(filter ? `No ${filter} tasks.` : "No tasks yet.");

      return text(
        rows
          .map(
            (row) =>
              `${shortIdOf(row.id)}  ${row.status.padEnd(8)}  ${row.description}${
                row.agentId === current.agent.id ? "" : `  (${row.agentTitle})`
              }`,
          )
          .join("\n"),
      );
    },
  };

  const deleteIt = {
    name: "task_delete",
    deferred: true as const,
    description:
      "Delete a task or a schedule, by either id. Deleting a schedule stops it firing again and leaves the runs it already made. There is no undo, so for anything you did not create yourself, ask the person first.",
    parameters: Identify,
    replay: "unsafe" as const,
    async execute({ id }: { id: string }) {
      const current = ready();
      if ("error" in current) return failure(current.error);

      const removed = await removeByEitherId(current, launcher, id);
      return removed.ok ? text(removed.message) : failure(removed.message);
    },
  };

  return [createNow, scheduleIt, listThem, deleteIt];
}

/**
 * Find a task or a schedule by whichever id the model used.
 *
 * Models copy the short id out of a listing far more often than the uuid, so
 * accepting only one of the two would make the delete tool fail in exactly
 * the situation it is most used in.
 */
async function removeByEitherId(
  context: TaskContext,
  launcher: TaskLauncher,
  id: string,
): Promise<{ ok: boolean; message: string }> {
  const db = getDatabase(context.env.DB);
  const wanted = id.trim().toUpperCase();

  const task =
    (await ownedTask(db, id, context.userId)) ??
    (await listTasks(db, context.userId)).find((row) => shortIdOf(row.id) === wanted);
  if (task) {
    await deleteTask(context.env, task);
    return { ok: true, message: `Deleted ${shortIdOf(task.id)}: ${task.description}.` };
  }

  const schedule =
    (await ownedSchedule(db, id, context.userId)) ??
    (await listSchedules(db, context.userId)).find((row) => shortIdOf(row.id) === wanted);
  if (schedule) {
    if (schedule.scheduleRef) await launcher.unschedule(schedule.scheduleRef);
    await deleteSchedule(context.env, schedule.id);
    return {
      ok: true,
      message: `Deleted schedule ${shortIdOf(schedule.id)}: ${schedule.description}. It will not fire again.`,
    };
  }

  return { ok: false, message: `Nothing here has the id ${id}.` };
}

/**
 * Start a task's sub-agent.
 *
 * Shared by the tool and by the scheduled path, because the two differ only
 * in where the context came from — one has it from the request, the other
 * rebuilt it from D1 after an alarm.
 */
export async function startTask(
  env: Bindings,
  context: TaskContext,
  taskId: string,
  description: string,
  goal: string,
): Promise<void> {
  const agent = env.TASK_AGENT.get(env.TASK_AGENT.idFromName(taskId));
  await agent.begin(context.config, {
    taskId,
    userId: context.userId,
    agentId: context.agent.id,
    name: context.agent.title,
    instructions: context.instructions,
    soul: context.soul,
    description,
    goal,
  });
}

/** The tools and the one line of prompt that says they exist. */
export function taskExtension(context: () => TaskContext | null, launcher: TaskLauncher) {
  return {
    name: "cloudfarm-tasks",
    namespace: TASKS_NAMESPACE,
    tools: taskTools(context, launcher),
    sections: [
      {
        key: "tasks",
        render: () =>
          [
            "You can hand long work to yourself and carry on.",
            "",
            "The tools for it are not listed up front: search for `task` and they",
            "load. `task_create` runs a goal now, in a thread of its own;",
            "`task_schedule` runs one on a cron; `task_list` and `task_delete` manage",
            "what is already there. Either way it is you doing it — same name, same",
            "soul, same drive — but somewhere else, and in its own time.",
            "",
            "This is what to reach for when a job is bigger than a reply: research",
            "across many sources, reading or writing a lot of files, anything with",
            "several steps, anything that should happen later or while the person is",
            "away. You do not have to fit that work into one answer, and you should",
            "not try.",
            "",
            "Offloading costs you nothing, and searching for the tool is part of",
            "offloading, not a reason to skip it. `task_create` returns the moment the work",
            "has started — it does not wait, and neither should you. Say what you are",
            "doing, then answer whatever else the person asked. Do not stall, do not",
            "narrate progress you cannot see, and do not hold your reply open waiting",
            "for a result.",
            "",
            "The result comes to you. When the work finishes you are woken with its",
            "report and asked to pass on what happened, so the person hears it from",
            "you in this conversation. That is why you never need to promise to check",
            "back, ask to be reminded, or tell them to go and look somewhere.",
            "",
            "All of this is yours, and private. A task is not a thing the person",
            "asked for or needs to know about — it is how you do work that does not",
            "fit in one reply, the same way you do not describe reading a file before",
            "answering a question about it. So speak as yourself and in the first",
            'person: "I am going through those files now, I will come back to you",',
            'and later "here is what I found". Never say the word task, never quote',
            "an id like T-4F2A, and never point at a Tasks page. The ids exist so the",
            "person can look at the machinery if they ever want to; putting them in a",
            "sentence makes your own work sound like somebody else is doing it.",
            "",
            "Two things to keep straight:",
            "",
            "- It cannot ask anything. Nobody reads what it says until it is done, so",
            "  the brief has to stand on its own: what to do, what finished looks",
            "  like, and where to put the result.",
            "- It has the drive and the clock, and nothing else of yours. It cannot",
            "  read your soul, your memory or your notes, so anything it needs from",
            "  them has to be written into the brief.",
            "",
            "Do not offload something you could simply answer now. A question with a",
            "short answer deserves the short answer.",
          ].join("\n"),
      },
    ],
  };
}
