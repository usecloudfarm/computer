"use client";

import { useState } from "react";
import { Markdown } from "@pierre/words/react";
import { Code2, Eye } from "lucide-react";
import { TextPreview } from "./text";

/**
 * Markdown, rendered — with the source one click away.
 *
 * Both views matter and neither is a substitute. A rendered document is what
 * the file is *for*; the source is what an agent wrote and what somebody
 * debugging a mangled table needs to see. Rendered is the default because it
 * is the more common question.
 *
 * `allowedHtml={{}}` keeps no raw HTML at all. These files are written by
 * agents and by uploads, rendered on the user's own origin with their session
 * cookie attached — the same reason the chat renders messages this way.
 */
export function MarkdownPreview({ name, text }: { name: string; text: string }) {
  const [source, setSource] = useState(false);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {source ? (
        <TextPreview name={name} text={text} highlight />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
          <div className="words file-prose mx-auto max-w-[72ch] text-sm">
            <Markdown allowedHtml={{}} components={LINKS_IN_NEW_TAB}>
              {text}
            </Markdown>
          </div>
        </div>
      )}

      {!source ? (
        <footer className="text-muted border-border flex shrink-0 items-center justify-end border-t px-4 py-2 text-xs">
          <Toggle source={source} onToggle={() => setSource(true)} />
        </footer>
      ) : (
        /*
          The source view brings its own footer (line count, wrap), so the
          toggle is floated over it rather than stacking a second bar.
        */
        <div className="pointer-events-none absolute right-4 bottom-2.5 z-10">
          <div className="pointer-events-auto">
            <Toggle source={source} onToggle={() => setSource(false)} />
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({ source, onToggle }: { source: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="text-muted hover:bg-accent hover:text-foreground flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors"
    >
      {source ? (
        <>
          <Eye className="size-3.5" strokeWidth={1.75} /> Rendered
        </>
      ) : (
        <>
          <Code2 className="size-3.5" strokeWidth={1.75} /> Source
        </>
      )}
    </button>
  );
}

/** Absolute links leave the app, so they leave this tab. */
const LINKS_IN_NEW_TAB = {
  a: (html: string) =>
    /^<a\s[^>]*href="https?:/i.test(html)
      ? html.replace(/^<a\s/i, '<a target="_blank" rel="noreferrer noopener" ')
      : html,
};
