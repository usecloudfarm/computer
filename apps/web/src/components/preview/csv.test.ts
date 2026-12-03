import { describe, expect, it } from "vitest";
import { MAX_ROWS, delimiterFor, parseDelimited } from "./csv";

describe("parseDelimited", () => {
  it("reads a plain table", () => {
    expect(parseDelimited("a,b\n1,2").rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps a delimiter that sits inside quotes", () => {
    // The reason this is a scanner and not a split.
    expect(parseDelimited('name,note\n"Smith, Jane",hired').rows[1]).toEqual([
      "Smith, Jane",
      "hired",
    ]);
  });

  it("keeps a newline that sits inside quotes, as one row", () => {
    const { rows } = parseDelimited('a,b\n"line one\nline two",x');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual(["line one\nline two", "x"]);
  });

  it("reads a doubled quote as one literal quote", () => {
    expect(parseDelimited('say\n"he said ""no"""').rows[1]).toEqual(['he said "no"']);
  });

  it("treats CRLF as one line ending", () => {
    expect(parseDelimited("a,b\r\n1,2\r\n").rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("does not invent a row from a trailing newline", () => {
    expect(parseDelimited("a,b\n1,2\n").rows).toHaveLength(2);
  });

  it("keeps empty fields rather than dropping them", () => {
    // A row of three empties is three columns, not none: dropping them
    // would shift every cell after it into the wrong column.
    expect(parseDelimited("a,b,c\n,,").rows[1]).toEqual(["", "", ""]);
  });

  it("keeps a quoted empty field", () => {
    expect(parseDelimited('a,b\n"",x').rows[1]).toEqual(["", "x"]);
  });

  it("reads a single column with no delimiter at all", () => {
    expect(parseDelimited("one\ntwo").rows).toEqual([["one"], ["two"]]);
  });

  it("returns nothing for an empty file", () => {
    expect(parseDelimited("").rows).toEqual([]);
  });

  it("splits a tsv on tabs", () => {
    expect(parseDelimited("a\tb\n1\t2", "\t").rows[1]).toEqual(["1", "2"]);
  });

  it("stops at the row cap and says it did", () => {
    const table = parseDelimited(`${"x\n".repeat(MAX_ROWS + 50)}`);
    expect(table.rows).toHaveLength(MAX_ROWS);
    expect(table.truncated).toBe(true);
  });

  it("does not claim truncation when the file simply ends at the cap", () => {
    const table = parseDelimited("x\n".repeat(MAX_ROWS));
    expect(table.rows).toHaveLength(MAX_ROWS);
    expect(table.truncated).toBe(false);
  });
});

describe("delimiterFor", () => {
  it("picks tabs for a tsv and commas for everything else", () => {
    expect(delimiterFor("rows.tsv")).toBe("\t");
    expect(delimiterFor("rows.csv")).toBe(",");
    expect(delimiterFor("ROWS.TSV")).toBe("\t");
  });
});
