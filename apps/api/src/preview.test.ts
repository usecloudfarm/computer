import { describe, expect, it } from "vitest";
import { previewOf } from "./preview.js";

describe("previewOf", () => {
  it("takes the first line of plain prose", () => {
    expect(previewOf("Deployed to staging.\nTell me when to promote it.")).toBe(
      "Deployed to staging.",
    );
  });

  it("flattens the inline marks rather than showing them", () => {
    expect(previewOf("**APAC** led with `340`, ahead of [AMER](http://x) by 130.")).toBe(
      "APAC led with 340, ahead of AMER by 130.",
    );
    expect(previewOf("_Probably_ fine, though ~~not certain~~.")).toBe(
      "Probably fine, though not certain.",
    );
  });

  it("skips a divider, which is a bubble break rather than content", () => {
    expect(previewOf("---\n\nSecond thought.")).toBe("Second thought.");
  });

  it("skips a table and finds the sentence after it", () => {
    const body = ["| Region | Revenue |", "| --- | --- |", "| APAC | 340 |", "", "APAC led."].join(
      "\n",
    );
    expect(previewOf(body)).toBe("APAC led.");
  });

  it("skips a fenced block, including its contents", () => {
    const body = ["```sh", "rm -rf /", "# not a heading", "```", "Run that to check health."].join(
      "\n",
    );
    expect(previewOf(body)).toBe("Run that to check health.");
  });

  it("keeps the text of a heading, a quote and a list item", () => {
    expect(previewOf("## Summary\n\nbody")).toBe("Summary");
    expect(previewOf("> what you asked\n\nanswer")).toBe("what you asked");
    expect(previewOf("- First step\n- Second step")).toBe("First step");
    expect(previewOf("1. First step")).toBe("First step");
  });

  it("truncates a long line on a word-safe boundary with an ellipsis", () => {
    const long = `${"a".repeat(200)}`;
    const preview = previewOf(long);
    expect(preview.length).toBe(160);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("describes a reply that is only a table or only code", () => {
    expect(previewOf("| A | B |\n| --- | --- |\n| 1 | 2 |")).toBe("Sent a table");
    expect(previewOf("```js\nconst a = 1;\n```")).toBe("Sent some code");
  });

  it("is empty for an empty reply rather than throwing", () => {
    expect(previewOf("")).toBe("");
    expect(previewOf("\n\n   \n")).toBe("");
    expect(previewOf("---")).toBe("");
  });

  it("drops an image but keeps the words around it", () => {
    expect(previewOf("![a chart](http://x/y.png) and the numbers behind it")).toBe(
      "and the numbers behind it",
    );
  });
});
