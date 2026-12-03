import { describe, expect, it } from "vitest";
import { Computer, MemoryStorage, setTestDefaults } from "@cloudfarm/computer";
import wasmModule from "../../../rbash/vendor/rust_bash_bg.wasm";
import { rbashForWorkers } from "./workers.js";

/**
 * Downloading to a file: does what `curl -o` wrote survive the run?
 *
 * The replay mechanism rolls the filesystem back between attempts, so a
 * download is the one case where a write happens *after* a rollback. These
 * assert that the final attempt's file reaches the workspace, and that what
 * reaches it is what was sent.
 */
const workspace = async () => {
  setTestDefaults({
    provider: rbashForWorkers(wasmModule as WebAssembly.Module, { network: true }),
  });
  return new Computer({ storage: new MemoryStorage() }).createWorkspace("tester");
};

function serving(body: BodyInit, contentType = "text/plain") {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(body, { status: 200, headers: { "content-type": contentType } })) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

describe("downloading a file", () => {
  it("keeps a text file curl wrote", async () => {
    const restore = serving("hello from the host");
    try {
      const ws = await workspace();
      const result = await ws.exec("curl -s https://example.com/thing -o /data/thing.txt");
      expect(result.exitCode).toBe(0);

      expect(await ws.fs.readText("/thing.txt")).toBe("hello from the host");
    } finally {
      restore();
    }
  });

  it("keeps a file written from a redirect", async () => {
    const restore = serving("redirected body");
    try {
      const ws = await workspace();
      await ws.exec("curl -s https://example.com/thing > /data/out.txt");

      expect(await ws.fs.readText("/out.txt")).toContain("redirected");
    } finally {
      restore();
    }
  });

  /*
   * Known broken, and kept so it says so.
   *
   * `ShellResponse.body` is a `string` and the host fetcher does
   * `await response.text()`, so a response that is not valid UTF-8 is
   * decoded with replacement characters and re-encoded three bytes at a
   * time. A downloaded PNG arrives corrupt and about 1.8x its real size.
   *
   * Fixing it means carrying bytes across the wasm boundary — a change to
   * `ShellResponse` and to `net.rs` — rather than anything this package can
   * do alone. `it.fails` so the day somebody does fix it, this turns red
   * and asks to be promoted to an ordinary test.
   */
  it.fails("keeps binary bytes intact", async () => {
    // A PNG header: the first bytes are not valid UTF-8, which is where a
    // text-only transport loses them.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]);
    const restore = serving(png, "image/png");
    try {
      const ws = await workspace();
      await ws.exec("curl -s https://example.com/chart.png -o /data/chart.png");

      const saved = await ws.fs.read("/chart.png");
      expect(Array.from(saved.slice(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      expect(saved.byteLength).toBe(png.byteLength);
    } finally {
      restore();
    }
  });
});
