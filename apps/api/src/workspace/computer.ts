import { Computer } from "@cloudfarm/computer";
import { rbashForWorkers } from "@cloudfarm/rbash-sandbox/workers";
import type { ComputerHost, SandboxProvider } from "@cloudfarm/computer";
import shellWasm from "../../../../packages/rbash/vendor/rust_bash_bg.wasm";
import { DriveStorage } from "./r2-storage.js";
import type { Bindings } from "../env.js";
import type { AgentFiles } from "../agent-fs.js";

/**
 * The account's computer: a shell over its own files.
 *
 * `rbash` is a bash interpreter compiled to WebAssembly with an in-memory
 * filesystem — no container, no subprocess, about a millisecond to start —
 * so a Worker can host it. It brings `awk`, `sed`, `grep`, `rg`, `jq`,
 * `sqlite3` and the rest with it, which is why an agent with a shell needs
 * far fewer bespoke tools than one without: `sed -i`, `mv`, `rm` and a pipe
 * replace a tool each, and compose in ways no fixed set of tools can.
 *
 * Storage is the drive, not a scratch volume. The shell and the Files page
 * have to be looking at the same files or the agent is working in a private
 * world nobody can see. See r2-storage.ts.
 *
 * `root` is which corner of the drive it sees, and it is not optional in
 * practice. The sandbox copies everything visible into wasm memory before
 * each command and copies changes back after — it emulates a mount rather
 * than being one — so the visible set is what every command costs. Rooted
 * at an agent's own folder that is a few files; rooted at the whole drive
 * it is the whole drive, per `ls`.
 *
 * The wasm module is a static import because Workers refuses
 * `WebAssembly.compile` on bytes — a module has to arrive through the
 * bundler. That is the one thing `Computer` cannot discover for itself.
 */
export function computerFor(env: Bindings, root = "", files?: AgentFiles): Computer {
  /*
   * The provider is passed, not discovered.
   *
   * `Computer` finds a shell by dynamic import, which a bundler cannot
   * follow — in a Worker the module has to be named statically or it is not
   * in the bundle at all, and the Computer comes up with no `bash` at all.
   */
  return new Computer({
    storage: new DriveStorage(env, root, files),
    provider: guarded(rbashForWorkers(shellWasm, { network: true })),
  } as never);
}

/**
 * Addresses the shell may not reach.
 *
 * `Computer` hands a sandbox the raw `globalThis.fetch` — the allowlist in
 * `#runAction` guards app actions, not this — so without a guard `curl` in
 * the shell is unrestricted egress from the Worker. These are the ones that
 * are never a legitimate destination and are the shape of every SSRF: the
 * loopback, the link-local metadata address, and the private ranges.
 */
const BLOCKED = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /\.local$/i,
  /\.internal$/i,
];

/**
 * The same provider, with the shell's network bounded.
 *
 * Wrapped here rather than in `packages/computer`, because the limit is this
 * application's policy about its own agents rather than something every
 * Computer should be forced into.
 *
 * What this does **not** stop is the shell sending the drive's contents to
 * any public URL. A shell with a network and a filesystem can exfiltrate,
 * and the agent reads untrusted text all day — a web page, somebody else's
 * email — any of which could ask it to. Blocking the private ranges closes
 * the hole nobody chose; the rest is the capability that was asked for.
 */
function guarded(provider: SandboxProvider): SandboxProvider {
  return {
    ...provider,
    connect: (host: ComputerHost, resume?: never) =>
      provider.connect(
        {
          ...host,
          fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
            );
            if (url.protocol !== "https:" && url.protocol !== "http:") {
              throw new Error(`${url.protocol} is not a scheme this shell can use.`);
            }
            if (BLOCKED.some((one) => one.test(url.hostname))) {
              throw new Error(`${url.hostname} is not reachable from here.`);
            }
            return await host.fetch(input, init);
          },
        },
        resume,
      ),
  };
}
