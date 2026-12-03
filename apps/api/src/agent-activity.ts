/**
 * What the agent is doing, in a few words.
 *
 * The chat used to show a typing indicator for the whole of a run, which is
 * the same three dots whether the agent is thinking for a second or reading
 * a mailbox for thirty. This turns each tool call into a line a person can
 * read: "Searching the mailbox", "Reading report.pdf".
 *
 * For the handful of tools we wrote, the phrase is written by hand, because
 * we know what they do. For the sixty-odd that arrive from connected MCP
 * servers we have never seen, it is derived — and the thing that makes that
 * possible is a convention the servers already follow: a tool description
 * opens with an imperative verb. "Search the mailbox and return matching
 * threads." "Read one thread in full." "Write a draft and leave it in
 * Drafts." Turn that verb into a gerund and cut the clause short and you
 * have a sentence in the agent's own voice, for a tool nobody here has
 * heard of.
 *
 * Never the tool's name, and never an id. The agent is told not to say
 * "task" or quote `T-4F2A` to the person; an activity line reading
 * `task_create` would undo that in the UI.
 */

/** How long a line may be before it stops being glanceable. */
const MAX = 52;

const IRREGULAR: Record<string, string> = {
  be: "being",
  do: "doing",
  go: "going",
  run: "running",
  set: "setting",
  get: "getting",
  put: "putting",
  cut: "cutting",
};

/**
 * `search` → `searching`, `write` → `writing`, `run` → `running`.
 *
 * English spelling, roughly: drop a silent `e`, double a final consonant
 * after a single vowel, leave everything else alone. It is wrong for some
 * words and the cost of being wrong is a slightly odd line that is still
 * true, which is a good trade for not writing sixty of these by hand.
 */
export function gerund(verb: string): string {
  const word = verb.toLowerCase();
  const known = IRREGULAR[word];
  if (known) return known;

  // `make` → `making`, but `see` → `seeing` and `be` is above.
  if (word.endsWith("e") && !word.endsWith("ee") && word.length > 2) {
    return `${word.slice(0, -1)}ing`;
  }
  // `run` → `running`: a single vowel between two consonants, and not a
  // digraph like `read` or a cluster like `list`.
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(word) && word.length <= 4) {
    return `${word}${word.at(-1)}ing`;
  }
  return `${word}ing`;
}

/** The first sentence, or the first clause of a long one. */
function opening(description: string): string {
  const sentence = description.split(/(?<=\.)\s/)[0] ?? description;
  // A long sentence usually hangs a second idea off `and` or a comma; the
  // first part is the action and the rest is detail nobody is reading
  // while they wait.
  const clause = sentence.split(/,| and | that | which | so /)[0] ?? sentence;
  return clause.replace(/\.$/, "").trim();
}

function shorten(text: string): string {
  if (text.length <= MAX) return text;
  const cut = text.slice(0, MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * A line for a tool we did not write.
 *
 * `description` is the server's own, `tool` its own name, and `server` what
 * the person called the app. The description is tried first because it is
 * prose meant for a reader; the name is the fallback, humanised.
 */
export function describeRemoteCall(options: {
  server?: string;
  tool: string;
  description?: string;
}): string {
  const opened = options.description ? opening(options.description) : "";
  const words = opened.split(/\s+/).filter(Boolean);

  if (words.length >= 2 && /^[a-zA-Z]+$/.test(words[0]!)) {
    const phrase = [gerund(words[0]!), ...words.slice(1)].join(" ");
    return shorten(`${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`);
  }

  /*
   * No usable description. The tool's own name, with the server's prefix
   * taken off so `gmail_search_threads` does not read "Gmail: gmail search
   * threads".
   */
  const bare = options.tool.replace(/[_-]+/g, " ").trim();
  const [first, ...rest] = bare.split(" ");
  const phrase = first ? [gerund(first), ...rest].join(" ") : bare;
  const named = `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`;
  return shorten(options.server ? `${named} · ${options.server}` : named);
}

/** The last part of a path: what a person would call the file. */
function fileName(value: unknown): string {
  const path = typeof value === "string" ? value.trim() : "";
  // `findLast`, not `filter(...).at(-1)`: a trailing slash should not make
  // the name an empty string.
  return path.split("/").findLast(Boolean) ?? "a file";
}

/**
 * Lines for the tools we wrote.
 *
 * Written by hand because we know what they do, and because a derived line
 * would be worse: `bash` would read "Running a bash command in your own
 * folder on the drive", and the arguments are where the useful part is — a
 * filename, not a verb.
 *
 * The command itself is deliberately not shown. It can be long, it can
 * contain a token somebody pasted, and "Running a command" is as much as a
 * person waiting actually wants.
 */
const OWN: Record<string, (args: Record<string, unknown>) => string> = {
  read_file: (args) => `Reading ${fileName(args.path)}`,
  ask_about_file: (args) => `Looking through ${fileName(args.path)}`,
  write: (args) => `Writing ${fileName(args.path)}`,
  edit: (args) => `Editing ${fileName(args.path)}`,
  bash: (args) =>
    typeof args.directory === "string" && args.directory.trim()
      ? `Running a command in ${fileName(args.directory)}`
      : "Running a command",
  // Never the word "task", never an id: the agent is told not to say either
  // to the person, and this is shown to the person.
  task_create: () => "Starting some work in the background",
  task_schedule: () => "Setting up something to run regularly",
  task_list: () => "Checking on work in the background",
  task_delete: () => "Tidying up background work",
  tool_search: () => "Looking for the right tool",
  code: () => "Working through a few steps",
};

/**
 * What to show while a tool runs.
 *
 * Ours by name; anything else from its own description, which is how a
 * server we have never seen still gets a sentence rather than an
 * identifier.
 */
export function actionFor(tool: { name: string; description?: string }, args: unknown): string {
  const own = OWN[tool.name];
  if (own) {
    try {
      return own((args ?? {}) as Record<string, unknown>);
    } catch {
      // A malformed argument is the tool's problem to report, not a reason
      // to have nothing to show.
    }
  }
  return describeRemoteCall({
    tool: tool.name,
    ...(tool.description ? { description: tool.description } : {}),
  });
}

/**
 * Wrap an extension so every tool call says what it is.
 *
 * At the tool rather than through Pi's conversation watch, because this is
 * the one place that sees a call *starting*. A watch reports entries once
 * they are committed, which for a tool is when it has already finished —
 * exactly the moment the line stops being useful. It also catches calls a
 * code-mode script makes, which never pass through the model at all.
 *
 * Nothing is cleared when a call ends: the next one replaces it, and the
 * run's end clears it. Clearing here would blink the line off between
 * every call in a sequence, which reads as broken rather than busy.
 */
export function announcing<E extends { tools?: readonly unknown[] }>(
  extension: E,
  announce: (action: string) => void,
): E {
  if (!extension.tools) return extension;

  const wrapped = extension.tools.map((entry) => {
    const tool = entry as {
      name: string;
      description?: string;
      execute?: (...args: unknown[]) => unknown;
    };
    if (typeof tool.execute !== "function") return entry;

    const original = tool.execute.bind(tool);
    return {
      ...tool,
      execute: (...args: unknown[]) => {
        try {
          announce(actionFor(tool, args[0]));
        } catch {
          // Saying what is happening must never stop it happening.
        }
        return original(...args);
      },
    };
  });

  return { ...extension, tools: wrapped };
}
