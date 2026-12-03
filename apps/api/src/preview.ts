/**
 * One line of a reply, for the chat list.
 *
 * A reply is Markdown now, and it is written to be read as several bubbles:
 * dividers, tables, fenced code. None of that survives being squeezed into a
 * single line of a list, so rather than truncating the raw text — which can
 * easily yield `| Region | Revenue |` or a bare ``` — this finds the first
 * line that is actually a sentence and flattens the inline marks in it.
 *
 * Kept apart from the agent so it can be tested without one.
 */

/** Longer than any list row will show, short enough to store on every chat. */
const MAX = 160;

const DIVIDER = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^\s*(?:```|~~~)/;
const TABLE_ROW = /^\s*\|/;
const QUOTE = /^\s*>\s?/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
const HEADING = /^\s*#{1,6}\s+/;

/** `**bold**`, `` `code` ``, `[text](url)` → what they say. */
function flatten(line: string): string {
  return (
    line
      // A link becomes its text; a bare image becomes nothing worth showing.
      .replace(/!\[[^\]]*]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
      .replace(/`+([^`]+)`+/g, "$1")
      .replace(/(\*\*|__)(.*?)\1/g, "$2")
      .replace(/(\*|_)(.*?)\1/g, "$2")
      .replace(/~~(.*?)~~/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

export function previewOf(body: string): string {
  const lines = body.split("\n");
  let inFence = false;

  for (const raw of lines) {
    // A fence runs until it closes, and nothing inside it is a sentence.
    if (FENCE.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const line = raw.trim();
    if (!line) continue;
    if (DIVIDER.test(line) || TABLE_ROW.test(line)) continue;

    // A heading, a quote or a list marker is punctuation around the text
    // rather than text: keep what follows it.
    const text = flatten(line.replace(HEADING, "").replace(QUOTE, "").replace(BULLET, ""));
    if (!text) continue;

    return text.length > MAX ? `${text.slice(0, MAX - 1).trimEnd()}…` : text;
  }

  // Every line was a table, a fence or a rule. Say what it was rather than
  // leaving the row blank.
  if (lines.some((line) => FENCE.test(line))) return "Sent some code";
  if (lines.some((line) => TABLE_ROW.test(line))) return "Sent a table";
  return "";
}
