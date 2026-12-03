/**
 * Delimited text, parsed properly.
 *
 * A `split(",")` is wrong for most real CSVs: a quoted field may contain the
 * delimiter, a newline, or an escaped quote, and all three appear the moment
 * a file comes out of a spreadsheet. So this is a character scanner rather
 * than a split — it is barely longer and it does not silently shred a row
 * halfway down a file that looked fine at the top.
 *
 * RFC 4180 with the usual concessions: CRLF or LF, `""` as an escaped quote
 * inside a quoted field, and a trailing newline that does not invent a row.
 */
export type Table = { rows: string[][]; truncated: boolean };

/**
 * Rows past this are dropped.
 *
 * A table is laid out as DOM, and 50,000 `<tr>`s is a frozen tab. The cap is
 * reported rather than hidden, so the pane can say so instead of quietly
 * showing a third of a file as if it were all of it.
 */
export const MAX_ROWS = 2000;

export function parseDelimited(text: string, delimiter = ","): Table {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let dirty = false;

  const endField = () => {
    row.push(field);
    field = "";
    dirty = true;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
    dirty = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;

    if (quoted) {
      if (char !== '"') {
        field += char;
        continue;
      }
      // `""` is one literal quote; a lone quote closes the field.
      if (text[index + 1] === '"') {
        field += '"';
        index += 1;
        continue;
      }
      quoted = false;
      continue;
    }

    if (char === '"' && field === "") {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      endField();
      continue;
    }
    if (char === "\n" || char === "\r") {
      // CRLF is one line ending, not two.
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRow();
      if (rows.length >= MAX_ROWS) return { rows, truncated: index < text.length - 1 };
      continue;
    }
    field += char;
    dirty = true;
  }

  // A trailing newline has already closed its row; anything left is a row.
  if (dirty || field !== "" || row.length > 0) endRow();

  return { rows, truncated: false };
}

/** `\t` for a `.tsv`, `,` for everything else. */
export function delimiterFor(name: string): string {
  return name.toLowerCase().endsWith(".tsv") ? "\t" : ",";
}
