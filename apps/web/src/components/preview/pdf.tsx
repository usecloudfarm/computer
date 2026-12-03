"use client";

import dynamic from "next/dynamic";
import { PreviewLoading } from "./chrome";
import type { DriveEntry } from "@/lib/api";

/**
 * The PDF viewer, kept off the server.
 *
 * A client component is still rendered on the server to produce the first
 * HTML, and react-pdf touches `document` while it is being imported — so
 * merely naming it in an import crashes the render with "document is not
 * defined", before any of its own code runs. `ssr: false` is what makes the
 * import itself wait for the browser.
 *
 * It is a separate module rather than a `dynamic()` inside the viewer for
 * the same reason: the import has to be the thing that is deferred, and an
 * import at the top of the viewer's own file would already have happened.
 */
const PdfDocument = dynamic(() => import("./pdf-document").then((module) => module.PdfDocument), {
  ssr: false,
  loading: () => <PreviewLoading />,
});

export function PdfPreview({ entry, onDownload }: { entry: DriveEntry; onDownload: () => void }) {
  return <PdfDocument entry={entry} onDownload={onDownload} />;
}
