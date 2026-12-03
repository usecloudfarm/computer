import { describe, expect, it } from "vitest";
import { actionFor } from "./agent-activity.js";

/** Real descriptions, as the servers publish them. */
const REAL: [string, string, unknown, string][] = [
  [
    "gmail_search_threads",
    "Search the mailbox and return matching threads, newest first, with sender, subject, date and a snippet.",
    {},
    "",
  ],
  ["gmail_create_draft", "Write a draft and leave it in Drafts. It is never sent.", {}, ""],
  ["gmail_list_labels", "List the mailbox's labels and their ids.", {}, ""],
  [
    "firecrawl_scrape",
    "Scrape one URL and return its content: markdown by default, or HTML.",
    {},
    "",
  ],
  ["deepwiki_read_wiki_contents", "View documents about a GitHub repository.", {}, ""],
  [
    "api_sequel_sh_sequel_execute",
    "Execute a query against a connected data source and return rows.",
    {},
    "",
  ],
  ["read_file", "", { path: "Documents/report.pdf" }, "Reading report.pdf"],
  ["edit", "", { path: "MEMORY.md" }, "Editing MEMORY.md"],
  ["bash", "", { command: "export TOKEN=secret && curl …" }, "Running a command"],
  ["bash", "", { directory: "Documents" }, "Running a command in Documents"],
  ["task_create", "Start a task now.", {}, "Starting some work in the background"],
];

describe("action lines for real tools", () => {
  it.each(REAL)("%s reads as a sentence", (name, description, args, exact) => {
    const line = actionFor({ name, ...(description ? { description } : {}) }, args);

    // Never an identifier, never an id, always something a person reads.
    expect(line).not.toContain("_");
    expect(line.length).toBeLessThanOrEqual(53);
    expect(line[0]).toBe(line[0]?.toUpperCase());
    if (exact) expect(line).toBe(exact);
  });

  it("never leaks a command the person pasted a token into", () => {
    const line = actionFor(
      { name: "bash" },
      { command: "curl -H 'Authorization: Bearer sk-live-1234'" },
    );

    expect(line).toBe("Running a command");
    expect(line).not.toContain("sk-live");
  });

  it("never says the word task to the person", () => {
    for (const name of ["task_create", "task_schedule", "task_list", "task_delete"]) {
      expect(actionFor({ name }, {}).toLowerCase()).not.toContain("task");
    }
  });
});
