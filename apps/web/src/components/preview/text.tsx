"use client";

import { useMemo, useState } from "react";
import { detectLanguage, tokenize } from "rangi";
import { geist } from "rangi/themes";
import { WrapText } from "lucide-react";
import { extensionOf } from "./kind";

/**
 * Source and plain text, with line numbers.
 *
 * Highlighted by rangi, the same tokeniser the chat's code bubbles use, so a
 * file and a snippet of it in a thread are coloured identically. It returns
 * plain data and nothing is injected as HTML: every token becomes a span.
 *
 * Line numbers are the reason this is not simply a `<pre>`. Somebody looking
 * at a file in a file manager is usually trying to find or cite a line, and a
 * gutter is what makes that possible. rangi's tokens run across newlines, so
 * they are cut into lines here rather than rendered as one stream.
 */

const PAIR = geist as unknown as {
  light: { fg: string; tokens: Record<string, string> };
  dark: { fg: string; tokens: Record<string, string> };
};

/** `light-dark()` resolves per element, so one render serves both themes. */
function colourFor(type: string | undefined) {
  if (!type) return undefined;
  const light = PAIR.light.tokens[type];
  const dark = PAIR.dark.tokens[type];
  if (!light || !dark) return undefined;
  return `light-dark(${light}, ${dark})`;
}

type Piece = { text: string; colour: string | undefined };

/**
 * Tokens → lines.
 *
 * A token may contain newlines (a block comment, a template literal), so a
 * line is not a token and a token is not a line. Splitting on `\n` and
 * starting a new line for every part after the first is what reconciles the
 * two.
 */
function toLines(pieces: readonly Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];

  for (const piece of pieces) {
    const parts = piece.text.split("\n");
    for (const [index, part] of parts.entries()) {
      if (index > 0) lines.push([]);
      if (part !== "") lines.at(-1)!.push({ text: part, colour: piece.colour });
    }
  }
  return lines;
}

export function TextPreview({
  name,
  text,
  highlight,
}: {
  name: string;
  text: string;
  /** Off for a log or a `.txt`: there is no grammar to colour. */
  highlight: boolean;
}) {
  const [wrap, setWrap] = useState(false);

  const lines = useMemo(() => {
    if (!highlight) {
      return toLines([{ text, colour: undefined }]);
    }
    const extension = extensionOf(name);
    const lang = extension || detectLanguage(text);
    const tokens = tokenize(text, { lang });
    return toLines(tokens.map((token) => ({ text: token.text, colour: colourFor(token.type) })));
  }, [name, text, highlight]);

  // A gutter sized to the widest number, so the code does not shift at 100.
  const gutter = `${String(lines.length).length}ch`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <pre
          className={`font-mono text-[0.8125rem] leading-[1.6] ${wrap ? "whitespace-pre-wrap" : "whitespace-pre"}`}
        >
          <code>
            {lines.map((pieces, index) => (
              <span key={index} className="flex">
                {/*
                  `select-none` so copying a range of lines copies the code
                  and not the numbers beside it.
                */}
                <span
                  aria-hidden
                  style={{ width: gutter }}
                  className="text-muted/60 bg-card sticky left-0 mr-4 shrink-0 pl-4 text-right tabular-nums select-none"
                >
                  {index + 1}
                </span>
                <span className={`min-w-0 pr-4 ${wrap ? "break-words" : ""}`}>
                  {pieces.map((piece, at) => (
                    <span key={at} style={piece.colour ? { color: piece.colour } : undefined}>
                      {piece.text}
                    </span>
                  ))}
                  {/* An empty line still needs height. */}
                  {pieces.length === 0 ? "​" : null}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>

      <footer className="text-muted border-border flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs">
        <span className="tabular-nums">
          {lines.length} {lines.length === 1 ? "line" : "lines"}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setWrap((on) => !on)}
          aria-pressed={wrap}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors ${
            wrap ? "bg-accent text-foreground" : "hover:bg-accent hover:text-foreground"
          }`}
        >
          <WrapText className="size-3.5" strokeWidth={1.75} /> Wrap
        </button>
      </footer>
    </div>
  );
}
