"use client";

import { useEffect, useState } from "react";
import { TEXT_LIMIT } from "./kind";
import { contentUrl } from "./chrome";

export type TextState =
  { status: "loading" } | { status: "ready"; text: string } | { status: "error"; message: string };

/**
 * The file's text, fetched once per path.
 *
 * Aborted on unmount and on a change of path, because clicking down a list of
 * files faster than they load would otherwise leave several requests racing
 * and the last one to arrive — not the last one asked for — winning.
 *
 * Only runs when a text-backed viewer is actually going to use the result;
 * `enabled` is false for an image, a PDF or a video, which fetch their own
 * bytes through the element that displays them.
 *
 * The size guard is checked before the request rather than while reading it:
 * the listing already told us how big the file is, so refusing costs nothing
 * and there is no reason to start a download we intend to abandon.
 */
export function useFileText(path: string, size: number, enabled: boolean): TextState {
  const [state, setState] = useState<TextState>({ status: "loading" });

  useEffect(() => {
    /*
     * An image or a PDF is fetched by the element that renders it, not here.
     * Without this the hook downloaded every file a second time, as text, to
     * hand the result to a viewer that never asked for it.
     */
    if (!enabled) return;

    if (size > TEXT_LIMIT) {
      setState({
        status: "error",
        message: "This file is too large to show here.",
      });
      return;
    }

    const controller = new AbortController();
    setState({ status: "loading" });

    void (async () => {
      try {
        const response = await fetch(contentUrl(path), { signal: controller.signal });
        if (!response.ok) {
          setState({ status: "error", message: `The drive answered ${response.status}.` });
          return;
        }
        setState({ status: "ready", text: await response.text() });
      } catch (error) {
        // An abort is this effect being replaced, not a failure to report.
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "The file could not be read.",
        });
      }
    })();

    return () => controller.abort();
  }, [path, size, enabled]);

  return state;
}
