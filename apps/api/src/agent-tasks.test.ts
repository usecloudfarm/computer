import { describe, expect, it } from "vitest";
import { taskExtension } from "./agent-tasks.js";

const launcher = {
  start: async () => ({ taskId: "t", shortId: "T-1" }),
  schedule: async () => ({ ref: "r", nextRunAt: null }),
  unschedule: async () => {},
} as never;

describe("tasks as an app", () => {
  const extension = taskExtension(() => null, launcher);

  it("is one namespace, the app's name", () => {
    expect(extension.namespace?.name).toBe("task");
  });

  it("offers four verbs, all under that name", () => {
    expect(extension.tools.map((tool) => tool.name).toSorted()).toEqual([
      "task_create",
      "task_delete",
      "task_list",
      "task_schedule",
    ]);
  });

  it("defers every one, so tool_search is the way in", () => {
    // The same arrangement the connected apps use: registered and
    // searchable, never declared until the agent goes looking.
    expect(extension.tools.every((tool) => tool.deferred === true)).toBe(true);
  });

  it("still says tasks exist, because deferring hides tools and not the idea", () => {
    const section = extension.sections[0]?.render();
    expect(section).toContain("hand long work to yourself");
    // And it must say how to reach them, or the agent cannot act on knowing.
    expect(section).toContain("search for `task`");
  });

  it("marks the acting verbs unsafe to replay", () => {
    const create = extension.tools.find((tool) => tool.name === "task_create");
    expect(create?.replay).toBe("unsafe");
  });
});
