import { Hono } from "hono";
import { getDatabase } from "./db/index.js";
import {
  countsByFilter,
  deleteSchedule,
  deleteTask,
  isTaskFilter,
  listSchedules,
  listTasks,
  ownedSchedule,
  ownedTask,
  shortIdOf,
  summarise,
  summariseSchedule,
} from "./task-store.js";
import { requireSession, type AuthedEnv } from "./session.js";

/**
 * The Tasks API.
 *
 * A list that never wakes a Durable Object — everything the page shows comes
 * from the index in D1 — and one route that does, for the log of a single
 * task, because that is the only thing the sub-agent alone knows.
 */
export const taskRoutes = new Hono<AuthedEnv>();

taskRoutes.use("/*", requireSession);

/**
 * One filter's worth of rows, with the counts for every filter.
 *
 * The counts come back with the list rather than from their own route, so
 * the sidebar and the list can never disagree about how many failed tasks
 * there are.
 */
taskRoutes.get("/", async (c) => {
  const db = getDatabase(c.env.DB);
  const userId = c.get("user").id;
  const requested = c.req.query("filter") ?? "";

  const counts = await countsByFilter(db, userId);

  if (requested === "scheduled") {
    const schedules = await listSchedules(db, userId);
    return c.json({
      filter: "scheduled",
      counts,
      tasks: [],
      schedules: schedules.map(summariseSchedule),
    });
  }

  const filter = isTaskFilter(requested) ? requested : undefined;
  const rows = await listTasks(db, userId, filter);
  return c.json({ filter: filter ?? "all", counts, tasks: rows.map(summarise), schedules: [] });
});

/**
 * One task, with the whole log: every message and every tool call.
 *
 * This is the route that wakes the sub-agent, which is why it is separate
 * from the list — opening the page should not wake one object per row.
 */
taskRoutes.get("/:taskId", async (c) => {
  const db = getDatabase(c.env.DB);
  const task = await ownedTask(db, c.req.param("taskId"), c.get("user").id);
  if (!task) return c.json({ error: "Not found" }, 404);

  const agent = c.env.TASK_AGENT.get(c.env.TASK_AGENT.idFromName(task.id));
  // A task that never started has no object to ask, and that is not an error.
  const events = task.startedAt ? await agent.events().catch(() => []) : [];

  return c.json({
    task: {
      ...summarise(task),
      instructions: task.instructions,
      outcome: task.outcome,
      scheduleId: task.scheduleId,
    },
    events,
  });
});

taskRoutes.delete("/:taskId", async (c) => {
  const db = getDatabase(c.env.DB);
  const task = await ownedTask(db, c.req.param("taskId"), c.get("user").id);
  if (!task) return c.json({ error: "Not found" }, 404);

  await deleteTask(c.env, task);
  return c.body(null, 204);
});

/**
 * Stop a schedule firing.
 *
 * The row is this app's record of the schedule; the alarm itself belongs to
 * the agent's own object, so both have to go. The alarm first: a row removed
 * while its alarm survived would fire into nothing every night.
 */
taskRoutes.delete("/schedules/:scheduleId", async (c) => {
  const db = getDatabase(c.env.DB);
  const schedule = await ownedSchedule(db, c.req.param("scheduleId"), c.get("user").id);
  if (!schedule) return c.json({ error: "Not found" }, 404);

  if (schedule.scheduleRef) {
    try {
      const agent = c.env.CHAT_AGENT.get(c.env.CHAT_AGENT.idFromName(schedule.agentId));
      await agent.cancelSchedule(schedule.scheduleRef);
    } catch (error) {
      console.error(`Could not cancel the alarm for ${shortIdOf(schedule.id)}`, error);
    }
  }

  await deleteSchedule(c.env, schedule.id);
  return c.body(null, 204);
});
