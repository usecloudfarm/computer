"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { Minus, Plus } from "lucide-react";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { contentUrl, PreviewLoading, PreviewNotice } from "./chrome";
import type { DriveEntry } from "@/lib/api";

/**
 * A PDF, drawn by us rather than by the browser.
 *
 * Loaded only in the browser — see `pdf.tsx`, which is the module everything
 * else imports. react-pdf reaches for `document` as it is imported, so this
 * file cannot be evaluated on the server at all.
 *
 * The alternative — an `<object>` pointing at the file — works, and it was
 * what this did first. What it cannot do is belong: it brings the browser's
 * own toolbar, which is grey in Chrome, absent in some builds, and different
 * again in Safari, sitting inside a pane the rest of the app designed. It
 * also cannot be told anything. Rendering it ourselves costs this file and
 * buys a viewer that matches everything beside it.
 *
 * `react-pdf` wraps Mozilla's pdf.js. That is the same engine the API uses
 * through `unpdf` to extract text, which is the real reason for the choice:
 * one PDF engine across the product means one set of quirks, and a file that
 * renders oddly here renders oddly there too, rather than two different
 * wrong answers.
 *
 * Opening a different file replaces this component rather than resetting it
 * — `FilePreview` is keyed by path. An effect that cleared the state instead
 * would be racing the load it is meant to precede, and under StrictMode it
 * loses: the second run of the effect lands after the document has resolved
 * and blanks a viewer that had just finished loading.
 */

/*
 * The worker, as a static file.
 *
 * pdf.js parses and rasterises on a worker thread and has to be told where
 * that script is. Two non-obvious things decide the form this takes.
 *
 * It is a plain path into `public/`, not the documented `new URL(…,
 * import.meta.url)`, because Turbopack answers that form by rewriting the
 * worker into its own chunk-loader wrapper, which pdf.js never completes a
 * handshake with. `scripts/copy-pdf-worker.mjs` puts the file there before
 * dev and before build, resolved from the `pdfjs-dist` the app actually
 * uses so the copy cannot drift. Same origin, so the renderer for somebody's
 * private files is never fetched from a CDN.
 *
 * And it is `workerSrc`, not a `workerPort` we construct and share. A
 * shared port looks tidier and is a trap: react-pdf destroys the worker
 * along with the document, so the second mount of a page — which is every
 * mount, under StrictMode — inherits a dead port and hangs with no error at
 * all. Letting pdf.js make its own worker per document means each one
 * disposes of something it owns.
 */
pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

/** Zoom stops, in the order a button walks them. 1 is fit-to-width. */
const STOPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/**
 * How long the pane's width must hold still before pages are redrawn.
 *
 * Comfortably longer than the side panel's slide, so one animation costs one
 * re-render rather than one per frame.
 */
const SETTLE = 300;

/** Pages this far outside the viewport are drawn before they are needed. */
const PREFETCH = "150% 0px";

/**
 * The band that decides which page you are *on*.
 *
 * Deliberately not `PREFETCH`: a margin wide enough to render pages early is
 * far too wide to name the current one, and reusing it reports the page
 * below the one filling the screen. Shrinking the root to a strip across the
 * middle asks the right question instead — which page is under the centre of
 * the pane.
 */
const CENTRE = "-45% 0px -45% 0px";

export function PdfDocument({ entry, onDownload }: { entry: DriveEntry; onDownload: () => void }) {
  const [pages, setPages] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const settled = useRef(0);

  /*
   * The pane's width, measured rather than assumed.
   *
   * A `<Page>` is rasterised at one fixed width, so it has to be told one —
   * there is no CSS answer. The details panel opening beside it changes that
   * width, which is why this is an observer and not a one-time read.
   */
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;

    /*
     * Settled width, not every width on the way to it.
     *
     * Rasterising a page is expensive, and the pane's width is animated —
     * a details panel sliding in changes it on every frame for a quarter of
     * a second. Reacting to each one re-renders every visible page a dozen
     * times to arrive where a single render would have. The first
     * measurement is taken at once, because until it lands there is nothing
     * on screen at all and a delay there is just a slower first paint.
     */
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(([measured]) => {
      if (!measured) return;
      // 48px of gutter, so a page is not flush against the scrollbar.
      const next = Math.max(measured.contentRect.width - 48, 120);

      clearTimeout(timer);
      if (settled.current === 0) {
        settled.current = next;
        setWidth(next);
        return;
      }
      timer = setTimeout(() => {
        settled.current = next;
        setWidth(next);
      }, SETTLE);
    });

    observer.observe(element);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  if (failed) {
    return (
      <PreviewNotice
        entry={entry}
        title="This PDF could not be displayed."
        detail={failed}
        onDownload={onDownload}
      />
    );
  }

  const step = (by: number) => {
    const at = STOPS.indexOf(zoom);
    const next = STOPS[Math.min(Math.max((at === -1 ? 2 : at) + by, 0), STOPS.length - 1)];
    if (next) setZoom(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="bg-background/40 min-h-0 flex-1 overflow-auto">
        <Document
          file={contentUrl(entry.path)}
          onLoadSuccess={(pdf) => setPages(pdf.numPages)}
          onLoadError={(error) => setFailed(error.message)}
          onSourceError={(error) => setFailed(error.message)}
          loading={<PreviewLoading />}
          // The states above are rendered by this component, not by a string
          // the library picks; an empty error here keeps it from doing both.
          error={<span />}
          noData={<span />}
          /*
           * `w-fit min-w-full`, not just `items-center`.
           *
           * A centred flex column whose child is wider than it overflows
           * equally to both sides, and the half that goes left is behind
           * scrollLeft 0 — unreachable. At 200% that silently hid the left
           * third of every page. Sizing the container to its widest child
           * puts the overflow where the scrollbar can get at it, and
           * `min-w-full` keeps a narrow page centred as before.
           */
          className="flex w-fit min-w-full flex-col items-center gap-4 py-6"
        >
          {width === 0
            ? null
            : Array.from({ length: pages }, (_, index) => (
                <LazyPage
                  key={index}
                  number={index + 1}
                  width={width * zoom}
                  root={scroller.current}
                  onVisible={setCurrent}
                />
              ))}
        </Document>
      </div>

      <footer className="text-muted border-border flex shrink-0 items-center gap-3 border-t px-4 py-2 text-xs">
        <span className="tabular-nums">{pages > 0 ? `Page ${current} of ${pages}` : "—"}</span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={zoom === STOPS[0]}
          aria-label="Zoom out"
          className="hover:bg-accent hover:text-foreground rounded-md p-1 transition-colors disabled:opacity-40"
        >
          <Minus className="size-3.5" strokeWidth={2} />
        </button>
        {/* Clicking the number goes back to fit-to-width, the only stop worth
            a shortcut. */}
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="hover:bg-accent hover:text-foreground w-12 rounded-md px-1 py-1 text-center tabular-nums transition-colors"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={zoom === STOPS.at(-1)}
          aria-label="Zoom in"
          className="hover:bg-accent hover:text-foreground rounded-md p-1 transition-colors disabled:opacity-40"
        >
          <Plus className="size-3.5" strokeWidth={2} />
        </button>
      </footer>
    </div>
  );
}

/**
 * One page, rasterised only once it is nearly on screen.
 *
 * A `<Page>` is a canvas the size of the page and a DOM text layer over it.
 * Mounting three hundred of them to look at the first is how a viewer locks
 * the tab for a minute on a long document. So each page starts as a box of
 * the right height and becomes a real page when the scroller approaches it —
 * which also makes the placeholder the thing that keeps the scrollbar
 * honest, rather than the page heights growing underneath the reader.
 */
function LazyPage({
  number,
  width,
  root,
  onVisible,
}: {
  number: number;
  /** Already measured: a page is rasterised at one fixed width. */
  width: number;
  root: Element | null;
  onVisible: (page: number) => void;
}) {
  const [show, setShow] = useState(number === 1);
  const [height, setHeight] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = box.current;
    if (!element || !root) return;

    // Draw it when it is nearly in view…
    const draw = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setShow(true);
      },
      { root, rootMargin: PREFETCH },
    );
    // …but only call it the current page when it is actually under the
    // middle of the pane.
    const current = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) onVisible(number);
      },
      { root, rootMargin: CENTRE },
    );

    draw.observe(element);
    current.observe(element);
    return () => {
      draw.disconnect();
      current.disconnect();
    };
  }, [root, number, onVisible]);

  const measured = useCallback(
    (page: { height: number; width: number }) => setHeight(page.height),
    [],
  );

  return (
    <div
      ref={box}
      // A4 until the real ratio is known, so the scrollbar starts about
      // right rather than at one row's worth of height. √2 is the ratio
      // every ISO paper size shares.
      style={{ width, minHeight: height ?? width * Math.SQRT2 }}
      className="shrink-0"
    >
      {show ? (
        <Page
          pageNumber={number}
          width={width}
          onRenderSuccess={measured}
          loading={<span />}
          className="overflow-hidden rounded-sm shadow-md"
        />
      ) : null}
    </div>
  );
}
