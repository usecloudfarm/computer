import { obj, opt, num, str } from "@earendil-works/pi-schema";
import { agentScratch, homePath } from "./drive-paths.js";
import { computerFor } from "./workspace/computer.js";
import type { Bindings } from "./env.js";
import type { AgentFiles } from "./agent-fs.js";

/**
 * A shell, over the agent's own corner of the drive.
 *
 * Most of what the dedicated drive tools did, bash does better and
 * composes: `ls`, `cat`, `mv`, `rm`, `sed -i`, and a pipe between any two
 * of them. rbash brings `awk`, `grep`, `rg`, `jq`, `sqlite3` and the rest
 * with it, compiled to WebAssembly with an in-memory filesystem, so a
 * Worker can host it with no container and no subprocess.
 *
 * **One folder at a time, chosen per command.** The sandbox is not a mount:
 * before each command it copies every file it can see into wasm memory, and
 * after it copies the changes back. So what it can see is what the command
 * costs, including `echo hi` — rooted at the whole drive that would be
 * gigabytes every time.
 *
 * The answer is not to root it somewhere small and keep a second set of
 * tools for everywhere else; it is to let the command say where it is
 * working. `directory` defaults to the agent's own folder and can be any
 * folder on the drive, so the shell reaches everything `list_drive` and
 * `write_drive_file` used to, and the cost stays proportional to the folder
 * named rather than to the drive.
 *
 * `read_file` survives this because it is not file I/O: it extracts text
 * from PDFs and hands images to the model as images. `cat` on a PDF is
 * noise.
 */

const Run = obj({
  command: str({
    description: "A bash command. The folder you are working in is /data.",
  }),
  directory: opt(
    str({
      description:
        "Which folder of the drive to work in, as a path from home such as `Documents` or `Downloads`. Defaults to your own working folder. Only this folder is visible to the command, so name the narrowest one that holds what you need.",
    }),
  ),
  timeoutMs: opt(
    num({ description: "How long to let it run, in milliseconds. Defaults to 20000." }),
  ),
});

/** Output beyond this is cut: a runaway `cat` should not fill the context. */
const MAX_OUTPUT = 20_000;

function clamp(text: string): string {
  return text.length > MAX_OUTPUT
    ? `${text.slice(0, MAX_OUTPUT)}\n…[output truncated at ${MAX_OUTPUT} characters]`
    : text;
}

export function shellTools(
  env: () => Bindings | null,
  /** Whose drive this is. Without it the shell writes into a phantom one. */
  userId: () => string | null,
  agentId: () => string,
  /** The agent's own files, overlaid at the root when it has any. */
  files: () => AgentFiles | null = () => null,
) {
  const run = {
    name: "bash",
    description:
      "Run a bash command over a folder of the drive. Has awk, sed, grep, rg, jq, sqlite3, curl, wget and the usual coreutils. A request costs more than it looks — the script restarts from the top for each one — so fetch once into a file and work from that, and prefer a connected app where one fits. The folder appears as /data and your changes are saved back to the drive. It defaults to your own working folder; pass `directory` to work in another, such as Documents. Only that folder is visible, so name the narrowest one that holds what you need. To read a PDF or an image, use read_file instead.",
    parameters: Run,
    // A command can write and delete. Rerunning a cut-off one would do it twice.
    replay: "unsafe" as const,
    async execute({
      command,
      directory,
      timeoutMs,
    }: {
      command: string;
      directory?: string;
      timeoutMs?: number;
    }) {
      const bindings = env();
      const owner = userId();
      if (!bindings || !owner) {
        return {
          output: [{ type: "text" as const, text: "The shell is not available on this run." }],
          isError: true,
        };
      }

      /*
       * A path from home, or the agent's own folder. `homePath` is what
       * stops `../` walking out of this account's drive — the same check
       * every drive route makes.
       */
      const asked = directory?.trim();
      const root = asked ? homePath(asked) : agentScratch(agentId());
      if (root === null) {
        return {
          output: [{ type: "text" as const, text: `${asked} is not a folder in your drive.` }],
          isError: true,
        };
      }

      try {
        const computer = computerFor(bindings, root, files() ?? undefined);
        /*
         * A workspace for this account, not `computer.exec()`.
         *
         * The convenience method makes a default workspace with the user id
         * `"default"`, so every file a command wrote landed under another
         * account's prefix: it persisted between calls, and was invisible
         * in the person's own drive. The shell looked like it worked and
         * nothing it produced was ever where they could see it.
         */
        const workspace = await computer.createWorkspace(owner);
        const result = await workspace.exec(
          command,
          timeoutMs === undefined ? undefined : { timeoutMs },
        );

        const parts = [result.stdout, result.stderr].filter((part) => part.trim()).join("\n");
        const text = clamp(parts || "(no output)");

        return {
          output: [{ type: "text" as const, text }],
          // A non-zero exit is the command's answer, not a broken tool — but
          // the model should see it as a failure rather than read past it.
          ...(result.exitCode === 0 ? {} : { isError: true }),
        };
      } catch (error) {
        return {
          output: [
            {
              type: "text" as const,
              text: error instanceof Error ? error.message : "The shell failed.",
            },
          ],
          isError: true,
        };
      }
    },
  };

  return [run];
}
