"use client";

import { useMemo } from "react";
import { delimiterFor, MAX_ROWS, parseDelimited } from "./csv";

/**
 * Delimited data, as the table it is.
 *
 * A CSV shown as text is a wall of commas; the whole point of opening one is
 * to see the columns line up. The first row is treated as a header, which is
 * true of nearly every CSV anybody keeps, and wrong harmlessly when it is
 * not — the row is still there, just bold.
 *
 * Row numbers down the side, because the reason to look at row 400 of a CSV
 * is usually that something else said row 400.
 */
export function TablePreview({ name, text }: { name: string; text: string }) {
  const { rows, truncated } = useMemo(() => parseDelimited(text, delimiterFor(name)), [name, text]);

  if (rows.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <p className="text-muted text-sm">This file has no rows.</p>
      </div>
    );
  }

  const [header, ...body] = rows;
  // A ragged file has rows longer than its header; the table has to be as
  // wide as its widest row or cells fall off the end.
  const columns = Math.max(...rows.map((row) => row.length));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10">
            <tr className="bg-card">
              <th className="text-muted border-border w-12 border-b px-3 py-2 text-right font-normal tabular-nums">
                #
              </th>
              {Array.from({ length: columns }, (_, index) => (
                <th
                  key={index}
                  scope="col"
                  className="border-border max-w-[32ch] truncate border-b px-3 py-2 font-medium"
                  title={header?.[index] ?? ""}
                >
                  {header?.[index] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, index) => (
              <tr key={index} className="hover:bg-accent/40">
                <td className="text-muted/60 w-12 px-3 py-1.5 text-right tabular-nums select-none">
                  {index + 2}
                </td>
                {Array.from({ length: columns }, (_, column) => (
                  <td
                    key={column}
                    className="max-w-[32ch] truncate px-3 py-1.5 align-top"
                    title={row[column] ?? ""}
                  >
                    {row[column] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <footer className="text-muted border-border flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs">
        <span className="tabular-nums">
          {body.length} {body.length === 1 ? "row" : "rows"} · {columns}{" "}
          {columns === 1 ? "column" : "columns"}
        </span>
        {truncated ? <span>First {MAX_ROWS} rows only — download for the rest.</span> : null}
      </footer>
    </div>
  );
}
