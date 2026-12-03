"use client";

import { detectLanguage, tokenize } from "rangi";
import { geist } from "rangi/themes";

/**
 * A fenced code block, on its own, in its own bubble.
 *
 * No header: the filename bar and copy button that editors put above a
 * snippet are chrome for a document, and a chat bubble is already small.
 * What a reader wants here is the code, legible, in the thread's own type
 * scale — so this is the code and nothing else.
 *
 * Highlighting is rangi, which tokenises synchronously and returns plain
 * data, so the colours are applied during render rather than by a pass over
 * the DOM afterwards. Nothing is injected as HTML: each token becomes a
 * span.
 */

const PAIR = geist as unknown as {
  light: { fg: string; tokens: Record<string, string> };
  dark: { fg: string; tokens: Record<string, string> };
};

/**
 * `light-dark()` resolves against the element's used colour scheme, which
 * `:root` declares, so one render serves both themes and switching does not
 * re-tokenise.
 */
function colourFor(type: string | undefined) {
  if (!type) return undefined;
  const light = PAIR.light.tokens[type];
  const dark = PAIR.dark.tokens[type];
  if (!light || !dark) return undefined;
  return `light-dark(${light}, ${dark})`;
}

/** `` ```ts … ``` `` → the language it claims and the lines between. */
export function parseFence(text: string): { lang: string; code: string } {
  const lines = text.split("\n");
  const opener = lines[0] ?? "";
  const info = opener
    .trimStart()
    .replace(/^(?:`{3,}|~{3,})/, "")
    .trim();
  // The closing fence may be missing — a reply can be cut off mid-block.
  const last = lines.at(-1)?.trimStart() ?? "";
  const end = /^(?:`{3,}|~{3,})\s*$/.test(last) ? -1 : undefined;
  const code = lines.slice(1, end).join("\n");
  // An info string can carry more than the language (`ts title="x"`).
  const lang = info.split(/\s+/)[0]?.toLowerCase() || detectLanguage(code);
  return { lang, code };
}

export function CodeBubble({ text }: { text: string }) {
  const { lang, code } = parseFence(text);
  const tokens = tokenize(code, { lang });

  return (
    <div className="bg-accent min-w-0 overflow-x-auto rounded-2xl px-4 py-3">
      <pre className="font-mono text-[0.8125rem] leading-[1.6]">
        <code>
          {tokens.map((token, index) => {
            const colour = colourFor(token.type);
            return colour ? (
              <span key={index} style={{ color: colour }}>
                {token.text}
              </span>
            ) : (
              <span key={index}>{token.text}</span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}
