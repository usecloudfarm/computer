/**
 * One assistant message, cut into the bubbles it should be shown as.
 *
 * Two things do the cutting. The agent splits deliberately with a `---`
 * divider, where it judges a break helps. And a table or a fenced code block
 * is pulled into a bubble of its own whether or not it was asked for,
 * because those are the two shapes that do not belong in the middle of a
 * sentence — they want their own width, their own type size, and their own
 * scroll.
 */

export type Segment = { kind: "prose" | "code" | "table"; text: string };

const FENCE = /^\s*(```|~~~)/;
const DIVIDER = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
/** `| --- | :--: |` and friends: the row that makes the one above a header. */
const TABLE_RULE = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;

function isTableRule(line: string) {
  return line.includes("-") && line.includes("|") && TABLE_RULE.test(line);
}

export function splitIntoBubbles(markdown: string): Segment[] {
  const lines = markdown.split("\n");
  const segments: Segment[] = [];
  let prose: string[] = [];

  const flushProse = () => {
    const text = prose.join("\n").trim();
    if (text) segments.push({ kind: "prose", text });
    prose = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;

    // A fence runs to its closing fence, or to the end if the model never
    // closed it — a half-written block is still a block.
    if (FENCE.test(line)) {
      flushProse();
      const marker = FENCE.exec(line)![1]!;
      const block = [line];
      index++;
      while (index < lines.length) {
        block.push(lines[index]!);
        if (lines[index]!.trimStart().startsWith(marker)) break;
        index++;
      }
      segments.push({ kind: "code", text: block.join("\n") });
      continue;
    }

    // A table is a row followed by its rule; everything pipe-shaped after
    // that belongs to it.
    const next = lines[index + 1];
    if (line.includes("|") && next !== undefined && isTableRule(next)) {
      flushProse();
      const table = [line, next];
      index += 2;
      while (index < lines.length && lines[index]!.includes("|")) {
        table.push(lines[index]!);
        index++;
      }
      index--;
      segments.push({ kind: "table", text: table.join("\n") });
      continue;
    }

    // The agent's own break. Dropped rather than rendered: the gap between
    // two bubbles already says what a rule would have.
    if (DIVIDER.test(line)) {
      flushProse();
      continue;
    }

    prose.push(line);
  }

  flushProse();
  // A message that is only whitespace still has to render as something.
  return segments.length > 0 ? segments : [{ kind: "prose", text: markdown.trim() }];
}
