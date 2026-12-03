import { createRequire } from "node:module";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Put pdf.js's worker where the browser can simply fetch it.
 *
 * The worker cannot be imported the usual way. `new URL(…, import.meta.url)`
 * is the documented form, and Turbopack answers it by rewriting the worker
 * into its own chunk-loading wrapper — which pdf.js, expecting its own
 * module, never finishes a handshake with. The document then hangs with no
 * error at all.
 *
 * A plain file in `public/` sidesteps every part of that: the browser gets
 * one real same-origin URL, started as the ES module it is. The cost is this
 * script, run before dev and before build, so the copy cannot drift from the
 * `pdfjs-dist` the app actually resolves — which is why the path is resolved
 * here rather than written down.
 */
const require = createRequire(import.meta.url);
const from = join(dirname(require.resolve("pdfjs-dist/package.json")), "build/pdf.worker.min.mjs");
const to = join(import.meta.dirname, "../public/pdf.worker.min.mjs");

await mkdir(dirname(to), { recursive: true });
await copyFile(from, to);
console.log(`pdf.js worker → ${to}`);
