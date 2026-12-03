import { describe, expect, it } from "vitest";
import { describeRemoteCall, gerund } from "./agent-activity.js";

describe("gerund", () => {
  it("adds -ing to an ordinary verb", () => {
    expect(gerund("search")).toBe("searching");
    expect(gerund("list")).toBe("listing");
    expect(gerund("fetch")).toBe("fetching");
    expect(gerund("send")).toBe("sending");
  });

  it("drops a silent e", () => {
    expect(gerund("write")).toBe("writing");
    expect(gerund("create")).toBe("creating");
    expect(gerund("scrape")).toBe("scraping");
    expect(gerund("make")).toBe("making");
  });

  it("keeps a double e", () => {
    expect(gerund("see")).toBe("seeing");
  });

  it("doubles a final consonant after a single vowel", () => {
    expect(gerund("run")).toBe("running");
    expect(gerund("get")).toBe("getting");
    expect(gerund("put")).toBe("putting");
  });

  it("does not double after a vowel pair", () => {
    // `read` is the one that catches a naive rule.
    expect(gerund("read")).toBe("reading");
  });

  it("does not double after a consonant cluster", () => {
    expect(gerund("start")).toBe("starting");
    expect(gerund("find")).toBe("finding");
  });
});

describe("describeRemoteCall", () => {
  it("turns a server's own description into something in the agent's voice", () => {
    expect(
      describeRemoteCall({
        server: "Gmail",
        tool: "search_threads",
        description: "Search the mailbox and return matching threads, newest first.",
      }),
    ).toBe("Searching the mailbox");
  });

  it("cuts a long description at its first idea", () => {
    expect(
      describeRemoteCall({
        server: "Gmail",
        tool: "get_thread",
        description: "Read one thread in full: every message, with headers and body.",
      }),
    ).toBe("Reading one thread in full: every message");
  });

  it("stops at the first sentence", () => {
    expect(
      describeRemoteCall({
        server: "Firecrawl",
        tool: "scrape",
        description: "Scrape a page. Returns markdown by default, or HTML.",
      }),
    ).toBe("Scraping a page");
  });

  it("never runs past a glanceable length", () => {
    const line = describeRemoteCall({
      server: "Somewhere",
      tool: "do_it",
      description: `Search ${"the very long mailbox ".repeat(10)}`,
    });

    expect(line.length).toBeLessThanOrEqual(53);
    expect(line.endsWith("…")).toBe(true);
  });

  it("falls back to the tool's own name when there is no description", () => {
    expect(describeRemoteCall({ server: "Sequel", tool: "run_query" })).toBe(
      "Running query · Sequel",
    );
  });

  it("falls back when the description does not start with a word", () => {
    expect(
      describeRemoteCall({ server: "Sequel", tool: "run_query", description: "(internal)" }),
    ).toBe("Running query · Sequel");
  });

  it("never shows the raw tool name when it has prose to use", () => {
    const line = describeRemoteCall({
      server: "Tasks",
      tool: "task_create",
      description: "Start a task now, in its own thread.",
    });

    expect(line).not.toContain("task_create");
    expect(line).toBe("Starting a task now");
  });
});
