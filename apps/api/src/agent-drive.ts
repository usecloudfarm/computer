import { arr, num, obj, opt, str } from "@earendil-works/pi-schema";
import { typeFor } from "./drive-mime.js";
import { AgentOverlay } from "./workspace/agent-overlay.js";
import { DriveFileSystem } from "./workspace/r2-storage.js";
import type { FileSystem } from "@cloudfarm/computer";
import {
  askModel,
  checkSize,
  extractPdf,
  kindOf,
  looksLikeImage,
  toBase64,
  TRANSCRIBE,
} from "./media.js";
import {
  AGENTS,
  DOCUMENTS,
  DOWNLOADS,
  UPLOADS,
  agentScratch,
  homePath,
  nameOf,
} from "./drive-paths.js";
import { isKnownPath } from "./agent-fs.js";
import type { AgentFiles } from "./agent-fs.js";
import type { AgentConfig } from "./agent.js";
import type { Drive } from "./drive.js";
import type { ToolRegistration } from "@earendil-works/pi-durable";

/**
 * The shared drive, as the agent sees it.
 *
 * The agent's own SOUL, MEMORY and notes are not here — those live in its
 * Durable Object and belong to one conversation. This is the account's
 * storage: the files the person uploaded, the files any agent has made, all
 * of it visible to every agent on the account. That is deliberate. An agent
 * asked about yesterday's spreadsheet should be able to find it whether or
 * not it was the agent that was there yesterday.
 *
 * No corner of it is walled off. An agent can read, write and delete
 * anywhere in the home, because the alternative is an agent that cannot do
 * what it was asked and cannot say why — a refusal from a tool is a dead end
 * the person never sees the reason for.
 *
 * What takes the place of those walls is judgement, in the prompt: destroying
 * or replacing something the agent did not create is a question for the
 * person, asked before the fact.
 *
 * That now rests entirely on the prompt. The dedicated write and delete
 * tools used to report what they had overwritten, so a mistake left a trace
 * in the transcript; `rm` and `>` in a shell do not, and nothing here can
 * make them. It is a real safety property given up in exchange for a shell
 * that composes, and worth knowing rather than discovering.
 */

const MAX_READ = 256 * 1024;

const Read = obj({
  path: str({ description: "The file to read." }),
  offset: opt(
    num({
      description: "First line to return, counting from 1. For reading a long file in parts.",
    }),
  ),
  limit: opt(num({ description: "How many lines to return. Defaults to the whole file." })),
});
const Write = obj({
  path: str({ description: "Where to write, such as `Documents/report.md` or `MEMORY.md`." }),
  content: str({ description: "The whole new contents of the file." }),
});
const Edit = obj({
  path: str({ description: "The file to change." }),
  edits: arr(
    obj({
      oldText: str({ description: "Text to replace. Must appear exactly once in the file." }),
      newText: str({ description: "What to put in its place. Empty string deletes it." }),
    }),
    { description: "Applied in order, each to the result of the last." },
  ),
});
const Ask = obj({
  path: str({ description: "The file to look at." }),
  question: str({ description: "What you want to know about it." }),
});

/**
 * A window on a file's text, the way Pi's own `read` does it.
 *
 * Lines rather than bytes, because `offset`/`limit` are for a model
 * reading a long file in parts and a line is the unit it reasons in. The
 * header says what was returned out of what, so a second call can ask for
 * the next stretch without guessing.
 */
function lineWindow(body: string, offset?: number, limit?: number): string {
  if (offset === undefined && limit === undefined) return body;

  const lines = body.split("\n");
  const from = Math.max((offset ?? 1) - 1, 0);
  const to = limit === undefined ? lines.length : from + limit;
  const slice = lines.slice(from, to);
  if (slice.length === lines.length) return body;

  return [`lines ${from + 1}-${from + slice.length} of ${lines.length}`, "", slice.join("\n")].join(
    "\n",
  );
}

function text(value: string) {
  return { output: [{ type: "text" as const, text: value }] };
}

function failure(value: string) {
  return { output: [{ type: "text" as const, text: value }], isError: true };
}

/**
 * Resolve a model-supplied path.
 *
 * The only thing refused is a string that is not a path in this home at all —
 * `..`, a control character, something absurdly deep. Where in the home it
 * points is not this function's business: the drive is shared, and which
 * parts of it to touch is a matter of judgement rather than of permissions.
 */
function resolve(raw: string): { path: string } | { error: string } {
  const path = homePath(raw);
  return path === null ? { error: `${raw} is not a path in the drive.` } : { path };
}

function bytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * `drive` is a getter rather than a value because the agent only learns whose
 * drive it is when a request arrives with the scope on it — an object woken
 * by an alarm has no user yet, and should say so rather than read someone's
 * files through a stale handle.
 */
export function driveTools(
  drive: () => Drive | null,
  /** The model key, for reading files that only a model can read. */
  config: () => AgentConfig | null = () => null,
  /**
   * The agent's own files, when it has any.
   *
   * `read_file` serves both these and the drive, because two readers called
   * almost the same thing is a choice the agent has to make before every
   * read and will sometimes get wrong. A task agent passes nothing here and
   * simply has no private files.
   */
  files: () => AgentFiles | null = () => null,
) {
  /**
   * Fetch a file and decide what it is, for the two tools that need it.
   *
   * Returns the bytes rather than a decision, because reading a PDF and
   * asking a question of one differ only in what is done with them.
   */
  async function fetchFile(raw: string) {
    const fs = drive();
    if (!fs) return { error: "The drive is not available on this run." };

    const resolved = resolve(raw);
    if ("error" in resolved) return resolved;
    const { path } = resolved;
    if (!path) return { error: "~ is a folder. Use bash with `ls` to look inside it." };

    const head = await fs.head(path);
    if (!head) {
      return {
        error: (await fs.isFolder(path))
          ? `${path} is a folder. Use bash with \`ls\` to look inside it.`
          : `${path} does not exist.`,
      };
    }

    const name = nameOf(path);
    const kind = kindOf(name);
    if (kind === "other") {
      return { error: `${path} is a ${typeFor(name)} file, which cannot be read as text or seen.` };
    }

    const tooBig = checkSize(kind, head.size);
    if (tooBig) return tooBig;
    if (kind === "text" && head.size > MAX_READ) {
      return { error: `${path} is ${bytes(head.size)}, too large to read in one piece.` };
    }

    const object = await fs.read(path);
    if (!object) return { error: `${path} does not exist.` };
    return { path, name, kind, object };
  }

  const readFile: ToolRegistration<typeof Read> = {
    name: "read_file",
    description:
      "Read a file: one of your own (SOUL.md, MEMORY.md, notes/YYYY-MM-DD.md) or anything on the shared drive, whatever kind it is. Text comes back as text. An image comes back as the image itself, which you can see — so look at it rather than guessing from the filename. A PDF comes back as text, scans included. For a long document where you only want one thing, ask_about_file is cheaper.",
    parameters: Read,
    replay: "safe",
    async execute({ path: raw, offset, limit }) {
      // The agent's own files first: they are named, few, and not on the drive.
      const own = files();
      const ownPath = homePath(raw) ?? raw;
      if (own && isKnownPath(ownPath)) {
        const content = own.read(ownPath);
        return content === null
          ? failure(`${ownPath} does not exist yet.`)
          : text(lineWindow(content, offset, limit));
      }

      const found = await fetchFile(raw);
      if ("error" in found) return failure(found.error);
      const { path, name, kind, object } = found;

      if (kind === "text") return text(lineWindow(await object.text(), offset, limit));

      /*
       * The bytes, once.
       *
       * An R2 object's body is a stream and can only be consumed once —
       * reading it for the base64 and again for the extractor throws "Body
       * has already been used". So it is read here and both paths work from
       * the same array.
       */
      const fileBytes = new Uint8Array(await object.arrayBuffer());

      if (kind === "image") {
        /*
         * Checked before it is handed over, because an image block is
         * forever: it stays in the transcript and the provider revalidates
         * it on every later request. A file that is not really an image
         * would end the conversation rather than this one read.
         */
        if (!looksLikeImage(fileBytes)) {
          return failure(
            `${path} is named like an image but its contents are not one — it may have been damaged on the way in. Nothing was read.`,
          );
        }

        /*
         * The image itself, not a description of it.
         *
         * Pi carries image content in a tool result and the model reading
         * it has eyes. Describing the picture here would mean a second
         * model call, a worse answer, and the agent unable to look again at
         * the part it cares about.
         */
        return {
          output: [
            { type: "text" as const, text: `${path}:` },
            { type: "image" as const, data: toBase64(fileBytes), mimeType: typeFor(name) },
          ],
        };
      }

      /*
       * The library first, the model only for what it cannot do.
       *
       * Most PDFs are text in a wrapper: extracting it locally is free,
       * instant and gives the same answer twice. A scan has no text layer,
       * and that is the one case worth a model call. Deciding by what came
       * back, rather than by the filename, is what lets one tool serve both.
       */
      const extracted = await extractPdf(fileBytes);
      if ("text" in extracted) {
        return text(
          `${path} (${extracted.pages} pages):\n\n${lineWindow(extracted.text, offset, limit)}`,
        );
      }

      const key = config();
      if (!key) {
        return failure(
          `${path} has no text layer — it is probably a scan — and reading it needs a model, which is not available here.`,
        );
      }

      const said = await askModel(key, { name, kind, data: toBase64(fileBytes) }, TRANSCRIBE);
      return "error" in said
        ? failure(`${path} could not be read: ${said.error}`)
        : text(said.text);
    },
  };

  const askAboutFile: ToolRegistration<typeof Ask> = {
    name: "ask_about_file",
    description:
      "Ask one question about a PDF or an image and get just the answer. Use this instead of read_file when the file is long and you want a figure, a date, a clause or a yes-or-no — it costs far less than reading the whole thing. For text files, read_file is already cheap; use that.",
    parameters: Ask,
    replay: "safe",
    async execute({ path: raw, question }) {
      const found = await fetchFile(raw);
      if ("error" in found) return failure(found.error);
      const { path, name, kind, object } = found;

      if (kind === "text") {
        return failure(`${path} is text — read_file gives you all of it, and costs less.`);
      }

      const key = config();
      if (!key) return failure("That needs a model to read the file, and none is available here.");

      const data = toBase64(new Uint8Array(await object.arrayBuffer()));
      const said = await askModel(key, { name, kind, data }, question);
      return "error" in said
        ? failure(`${path} could not be read: ${said.error}`)
        : text(said.text);
    },
  };

  /**
   * The drive and the agent's own files as one filesystem.
   *
   * Built per call rather than held, because the drive handle is itself
   * per-request. `AgentOverlay` is what makes a write to `MEMORY.md` reach
   * SQLite and a write to `Documents/x.md` reach R2 — and what refuses a
   * write to a note from a day that has passed. Writing those rules again
   * here would be writing them twice.
   */
  function filesystem(): FileSystem | null {
    const disk = drive();
    if (!disk) return null;
    const base = new DriveFileSystem(disk, "");
    const own = files();
    return own ? new AgentOverlay(base, own) : base;
  }

  const writeFile: ToolRegistration<typeof Write> = {
    name: "write",
    description:
      "Write a file, creating it or replacing what is there. Takes the whole new contents — to change part of a long file, `edit` is cheaper and safer. Replacing a file you did not write destroys what was in it: ask the person first.",
    parameters: Write,
    replay: "unsafe",
    async execute({ path: raw, content }) {
      const fs = filesystem();
      if (!fs) return failure("The drive is not available on this run.");

      try {
        const written = await fs.write(`/${homePath(raw) ?? raw}`, content);
        return text(`Wrote ${written.size} bytes to ${raw}.`);
      } catch (error) {
        return failure(error instanceof Error ? error.message : `${raw} could not be written.`);
      }
    },
  };

  const editFile: ToolRegistration<typeof Edit> = {
    name: "edit",
    description:
      "Change parts of a file by replacing exact text, leaving the rest alone. Each `oldText` must appear exactly once — include enough surrounding lines to make it unique. Cheaper than rewriting a long file, and it cannot lose the parts you did not mention.",
    parameters: Edit,
    replay: "unsafe",
    async execute({ path: raw, edits }) {
      const fs = filesystem();
      if (!fs) return failure("The drive is not available on this run.");
      const path = `/${homePath(raw) ?? raw}`;

      let body: string;
      try {
        body = await fs.readText(path);
      } catch {
        return failure(`${raw} does not exist.`);
      }

      /*
       * Every edit checked before any is written.
       *
       * A half-applied edit is worse than none: the file is left in a state
       * neither the model nor the person asked for, and the model cannot
       * tell which of its edits landed.
       */
      for (const [index, edit] of edits.entries()) {
        const count = body.split(edit.oldText).length - 1;
        if (count === 0) {
          return failure(
            `Edit ${index + 1} did not match: that text is not in ${raw}. Read it again — it may have changed.`,
          );
        }
        if (count > 1) {
          return failure(
            `Edit ${index + 1} matched ${count} places in ${raw}. Include more of the surrounding lines so it matches one.`,
          );
        }
        body = body.replace(edit.oldText, edit.newText);
      }

      try {
        await fs.write(path, body);
        return text(`Made ${edits.length} ${edits.length === 1 ? "edit" : "edits"} to ${raw}.`);
      } catch (error) {
        return failure(error instanceof Error ? error.message : `${raw} could not be written.`);
      }
    },
  };

  return [readFile, writeFile, editFile, askAboutFile];
}

/** What the prompt says about the drive. Kept beside the tools that honour it. */
export function driveSection(agentId: () => string): string {
  return [
    "You share a drive with the person and with their other agents. `~` is the top of it.",
    "",
    `- ~/${DOCUMENTS} — finished work. Put anything you make for the person here.`,
    `- ~/${DOWNLOADS} — things fetched from elsewhere.`,
    `- ~/${UPLOADS} — what the person has sent you in chat.`,
    `- ~/${agentScratch(agentId())} — yours. Drafts and working files. The other directories under ~/${AGENTS} belong to their own agents.`,
    "",
    "You can read and write anywhere in it. Nothing is locked, which means the care is yours to take:",
    "",
    "- Creating a new file needs no permission. Say where you put it.",
    `- Replacing or deleting something you did not write — anything in ~/${UPLOADS}, another agent's file, or work the person made — needs their say-so first. Tell them exactly which path, and wait. Do not fold it into a job they have already approved: "tidy this up" is not consent to delete a file.`,
    "- Nothing you delete can be recovered. There is no trash.",
    "- Inside your own working directory, do as you like.",
    "",
    "The person sees all of this in a file manager, so a file you leave in the wrong place is clutter they have to tidy. Look before you assume a file is or is not there: `bash` with `ls`, naming the folder you mean.",
  ].join("\n");
}
