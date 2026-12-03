"use client";

import { useCallback, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { contentUrl, PreviewNotice } from "./chrome";
import type { DriveEntry } from "@/lib/api";

/**
 * An image, on a surface that shows what is transparent in it.
 *
 * Fit-to-pane by default and actual-size on demand, because those are the two
 * questions somebody opening an image in a file manager actually has: what is
 * this, and is it the resolution I need. The natural dimensions are reported
 * for the same reason — a thumbnail scaled to fit tells you nothing about the
 * pixels underneath it.
 *
 * `next/image` is not used: the drive is an authenticated route, these files
 * are private, and optimising them would mean a Next server fetching and
 * caching the user's own pictures. A plain `img` sends the session cookie and
 * caches nothing.
 */
export function ImagePreview({ entry, onDownload }: { entry: DriveEntry; onDownload: () => void }) {
  const [actual, setActual] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);

  const read = (image: HTMLImageElement) =>
    setSize({ width: image.naturalWidth, height: image.naturalHeight });

  /*
   * A ref as well as `onLoad`, because a cached image is already decoded by
   * the time React attaches the handler and `load` never fires — which is
   * every visit after the first, and the only kind of visit you get while
   * clicking back and forth through a folder.
   */
  const measure = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth > 0) read(image);
  }, []);

  if (failed) {
    return (
      <PreviewNotice
        entry={entry}
        title="This image could not be displayed."
        detail="The file may be incomplete, or not the format its name claims."
        onDownload={onDownload}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="checkerboard flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        <img
          ref={measure}
          src={contentUrl(entry.path, true)}
          alt={entry.name}
          onLoad={(event) => read(event.currentTarget)}
          onError={() => setFailed(true)}
          className={
            actual ? "max-w-none shadow-sm" : "max-h-full max-w-full object-contain shadow-sm"
          }
        />
      </div>

      <footer className="text-muted border-border flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs">
        <span className="tabular-nums">{size ? `${size.width} × ${size.height}` : "—"}</span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setActual((on) => !on)}
          className="hover:bg-accent hover:text-foreground flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors"
        >
          {actual ? (
            <>
              <Minimize2 className="size-3.5" strokeWidth={1.75} /> Fit
            </>
          ) : (
            <>
              <Maximize2 className="size-3.5" strokeWidth={1.75} /> Actual size
            </>
          )}
        </button>
      </footer>
    </div>
  );
}
