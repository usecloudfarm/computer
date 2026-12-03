import { DurableObject } from "cloudflare:workers";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import {
  AssistantEntry,
  createRegistry,
  Harness,
  type ConversationInit,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import { eq, sql } from "drizzle-orm";
import { agentExtension } from "./agent-extension.js";
import { AgentFiles, defaultMemory, defaultSoul } from "./agent-fs.js";
import { getDatabase } from "./db/index.js";
import { chats } from "./db/schema.js";
import { Drive } from "./drive.js";
import { previewOf } from "./preview.js";
import { configForAgent } from "./agent-access.js";
import { startTask, taskExtension } from "./agent-tasks.js";
import { announcing } from "./agent-activity.js";
import { integrationExtension, listMcpTools, toRegistrations } from "./agent-integrations.js";
import { shellTools } from "./agent-shell.js";
import type { ToolSpec } from "./agent-integrations.js";
import { connectedServers } from "./integrations/store.js";
import { createTask, scheduleById, touchSchedule } from "./task-store.js";
import { SOUL } from "./agent-fs.js";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { createToolSearchExtension } from "@earendil-works/pi-durable/tool-search";
import { createInlineCodemodeSandbox } from "@earendil-works/pi-codemode/cloudflare";
import type { TaskContext, TaskLauncher } from "./agent-tasks.js";
import type { ConnectedServer } from "./integrations/store.js";
import type { Bindings } from "./env.js";

/** What the Worker tells the agent before it can call a model. */
export type AgentConfig = {
  provider: "anthropic";
  model: string;
  apiKey: string;
};

/**
 * Whose drive this agent works in, and which corner of it is its own.
 *
 * Not part of `AgentConfig` because it is not about the model: the object
 * needs it to open the shared drive at all, and it survives an eviction in
 * storage where the API key deliberately does not.
 */
export type AgentScope = {
  userId: string;
  /** The chat id. The object cannot recover its own name from the runtime. */
  agentId: string;
};

/** What the browser sends when somebody says something. */
export type AgentInput = {
  text: string;
  /** An excerpt of the message being answered. */
  replyTo?: string;
  /** Home-relative drive paths of files sent with the message. */
  attachments?: string[];
};

export type AgentMessage = {
  id: string;
  /** `event` is not something anybody said: see TASK_ENTRY_KIND. */
  role: "user" | "assistant" | "event";
  body: string;
  /** The message this one answers, as a short excerpt, when it answers one. */
  replyTo: string | null;
  /** Drive paths sent with the message, for the UI to show as chips. */
  attachments: string[];
  /** Present on an `event`: the task this card is about. */
  task?: { taskId: string; shortId: string; description: string; status: "done" | "failed" };
  createdAt: number;
};

const GREETING = "What do you want to do?";

/**
 * The entry kind this app writes when a message carries more than its text.
 *
 * `app.reply` was the earlier name, from when a quote was the only extra
 * thing a message could have. Entries with it are still in transcripts, so
 * the reader below accepts both and only the writer moved on.
 */
const ENTRY_KIND = "app.message";
const LEGACY_ENTRY_KIND = "app.reply";

/**
 * A task reporting back.
 *
 * The model needs the whole report to say anything useful about it, but the
 * person never typed it, so it must not appear as something they said. One
 * entry carries both readings: the composed text goes to the model, and the
 * UI renders the entry's data as a small card between the bubbles instead of
 * a user message. The same trick as a reply or an attachment, for the same
 * reason.
 */
const TASK_ENTRY_KIND = "app.task";

/**
 * How far back the chat is rendered.
 *
 * A number rather than paging because the UI has no "load more" yet: every
 * open sends the whole transcript down one socket frame, so this is the
 * point where a very long chat would start to hurt, and the oldest messages
 * are the ones to lose first.
 */
const TRANSCRIPT_LIMIT = 500;

/** What a finished task tells its parent. */
export type TaskReport = {
  taskId: string;
  shortId: string;
  userId: string;
  agentId: string;
  description: string;
  status: "done" | "failed";
  outcome: string;
};

/** What the model is told when a task comes back. */
function composeReport(report: TaskReport): string {
  return [
    report.status === "done"
      ? `The work you set going in the background — ${report.description} — has finished.`
      : `The work you set going in the background — ${report.description} — failed.`,
    "",
    "What came back:",
    "",
    report.outcome,
    "",
    "Now tell the person, in a sentence or two, as yourself. This was your own",
    "work, not a report from somebody else: say what you found or what you did,",
    `not that a task finished. Do not mention ${report.shortId} or any other id.`,
    "They have not seen any of this. Do not start more background work unless",
    "they ask for it.",
  ].join("\n");
}

/** The one string the model sees: quote, file list, then what was typed. */
function compose(text: string, replyTo: string | undefined, attachments: string[]): string {
  const parts: string[] = [];
  if (replyTo) parts.push(`> ${replyTo}`);
  if (attachments.length > 0) {
    parts.push(
      [
        attachments.length === 1 ? "Attached file:" : "Attached files:",
        ...attachments.map((path) => `- ~/${path}`),
        "Read them from the drive if they are relevant.",
      ].join("\n"),
    );
  }
  parts.push(text);
  return parts.join("\n\n");
}

/**
 * One Durable Object per chat, running Pi.
 *
 * Pi owns the transcript: messages, tool calls, retries and compaction all
 * live in its own `pi_*` tables in this object's SQLite. D1 keeps only the
 * chat index — who owns it, what it is called — because Pi knows nothing
 * about users and the chat list has to be readable without waking every
 * object.
 */
export class ChatAgent extends DurableObject<Bindings> {
  /**
   * The person's API key, held for the length of one call and never written
   * down. The sealed copy in D1 is the only one at rest; an unsealed second
   * copy in this object's storage would undo that. The cost is that a run
   * resumed by an alarm after an eviction has no key until the next request
   * brings one.
   */
  #apiKey: string | undefined;

  #credentials: CredentialStore = {
    read: async (providerId) =>
      providerId === "anthropic" && this.#apiKey
        ? ({ type: "api_key", key: this.#apiKey } satisfies Credential)
        : undefined,
    list: async () => (this.#apiKey ? [{ providerId: "anthropic", type: "api_key" }] : []),
    modify: async () => undefined,
    delete: async () => {},
  };

  /** This agent's own files, in this object's SQLite. */
  files = new AgentFiles(this.ctx.storage.sql);

  /** Named on start, and remembered so the prompt can say who it is. */
  #name = "an agent";

  /**
   * Set on start and refreshed by every request, because an object woken by
   * an alarm has no request to take it from. Until it is known the drive
   * tools say so rather than guessing at a user.
   */
  #scope: AgentScope | undefined;

  /**
   * The model config from the last request, so a task started mid-turn can
   * be given one. Holds the key, so it lives exactly as long as `#apiKey`
   * does and is never written to storage.
   */
  #config: AgentConfig | undefined;

  /** The face this agent wears, carried onto the tasks it creates. */
  #avatar: { shape: number | null; colour: number | null } | undefined;

  registry = this.#buildRegistry();

  harness = new PiHarness({
    harness: ({ storage, context, onWake }) => {
      const models = createModels({
        credentials: this.#credentials,
        // No filesystem and no ambient environment in a Worker, so auth
        // resolution is told so outright rather than left to probe for
        // files that cannot exist.
        authContext: { env: async () => undefined, fileExists: async () => false },
      });
      models.setProvider(anthropicProvider());

      return Harness.open(
        storage,
        {
          models,
          registry: this.registry,
          onWake,
          settings: {
            // Pi's own compaction. It summarises the older part of the
            // transcript and appends a `pi.compaction` entry that heads the
            // first entry it keeps, so the newest summary plus everything
            // after it is what the next request sees.
            compaction: {
              enabled: true,
              reserveTokens: 16_384,
              keepRecentTokens: 20_000,
              backgroundTokens: 32_768,
            },
          },
        },
        context,
      );
    },
  });

  /**
   * This agent's cron alarms, one per schedule it has made.
   *
   * A capability on this object rather than a central scheduler, because
   * the alarm belongs with the agent that owns the schedule: it already has
   * the identity, the soul and the drive the run will need, and a global
   * scheduler would have to reconstruct all three from a row.
   *
   * The callback is registered unconditionally in a field initialiser, as
   * the Scheduler requires — a name is rebound on every wake, and a schedule
   * whose callback is missing is a schedule that cannot fire.
   */
  scheduler = new Scheduler({
    callbacks: {
      runScheduledTask: async (payload: { scheduleId: string }) => {
        await this.#runScheduled(payload.scheduleId);
      },
    },
  });

  lifecycle = Lifecycle.install(this).use(this.harness).use(this.scheduler);

  #buildRegistry() {
    const registry = createRegistry();

    /*
     * Everything installed is wrapped, so a tool added later cannot quietly
     * be the one that says nothing.
     */
    const install = (extension: Parameters<typeof registry.install>[0]) =>
      registry.install(announcing(extension, (action) => this.#announce(action)));

    install(
      agentExtension(
        this.files,
        () => this.#name,
        () => this.#drive(),
        () => this.#scope?.agentId ?? "unknown",
        () => this.#config ?? null,
      ),
    );
    install(taskExtension(() => this.#taskContext(), this.#launcher()));

    /*
     * A shell over the agent's own folder.
     *
     * Alongside the drive tools rather than instead of them: this sees
     * `.agents/<id>/` and nothing else, because the sandbox copies what it
     * can see into wasm memory on every command. The drive tools are how
     * the rest of the drive is reached, and `read_file` is how a PDF or an
     * image is read at all.
     */
    install({
      name: "cloudfarm-shell",
      namespace: {
        name: "shell",
        description: "A bash shell over your own folder on the drive.",
        instructions: [
          "`/data` is your own folder and it persists. Pull what you need into",
          "it, work there, and write the result where it belongs.",
          "",
          "The rest of the drive is not mounted here: `read_file` reads anything",
          "on it, and is also the only thing that understands PDFs and images.",
        ].join("\n"),
      },
      tools: shellTools(
        () => (this.#scope ? this.env : null),
        () => this.#scope?.userId ?? null,
        () => this.#scope?.agentId ?? "unknown",
        () => this.files,
      ),
    });
    /*
     * The connected apps, with no tools yet: they are not known until the
     * servers load. `#publishMcpTools` re-installs this extension once they
     * are, which `Registry.install` does in place.
     */
    install(integrationExtension(() => this.#servers));

    /*
     * Pi's own tool search, which is what makes the MCP tools reachable:
     * they are registered `deferred`, so the model is not offered any of
     * them until `tool_search` ranks them against what it is doing and
     * loads the matches for the next request.
     */
    install(createToolSearchExtension());

    /*
     * Code mode, so a script can do in one call what would otherwise be a
     * dozen round trips — list the tasks, filter them, and delete the stale
     * ones without the model narrating each step. The inline sandbox runs
     * the script on this object's thread, which is the right trade here: our
     * scripts are short, and a separate sandbox Worker is another deployment
     * to keep in step for latency nobody would notice.
     */
    install(createCodemodeExtension({ sandbox: createInlineCodemodeSandbox() }));
    return registry;
  }

  /**
   * The apps this account has connected, with their keys unsealed.
   *
   * Loaded once per request rather than per tool call: a prompt section and
   * both app tools read it, and it is a D1 round trip plus a decrypt. Empty
   * until a request has brought the scope, which is also when the prompt
   * section correctly says nothing about connected apps.
   */
  #servers: ConnectedServer[] = [];

  async #loadServers(): Promise<void> {
    if (!this.#scope) return;
    try {
      this.#servers = await connectedServers(this.env, this.#scope.userId);
    } catch (error) {
      // A failure here costs the agent its apps for one turn, not the turn.
      console.error("Could not load connected apps", error);
      this.#servers = [];
    }
    await this.#publishMcpTools();
  }

  /**
   * Which servers the registered tools were built from.
   *
   * Listing them costs two round trips to each server, so it is done when
   * the set of connections changes rather than per request.
   */
  #toolsFor = "";

  /**
   * Register the connected servers' tools, deferred, for `tool_search`.
   *
   * The stored list is the point. A Durable Object is evicted whenever the
   * conversation goes quiet, and an in-memory cache dies with it — so the
   * first message after any pause paid for ten round trips to other
   * people's servers before the agent so much as looked busy. The list is
   * kept in this object's own storage, which is local and fast, and
   * refreshed behind the turn rather than in front of it.
   *
   * `Registry.install` replaces an extension with the same name in place
   * and publishes at once, so a refresh that finds something new takes
   * effect without rebuilding anything else.
   */
  async #publishMcpTools(): Promise<void> {
    const signature = this.#servers.map((server) => `${server.id}@${server.url}`).join("|");
    if (signature === this.#toolsFor) return;

    const key = `mcp-tools:${signature}`;
    const cached = await this.ctx.storage.get<ToolSpec[]>(key);

    if (cached) {
      this.registry.install(
        integrationExtension(() => this.#servers, toRegistrations(this.#servers, cached)),
      );
      this.#toolsFor = signature;
      // Behind the turn: what a server offers changes rarely, and the
      // person is waiting.
      this.ctx.waitUntil(this.#refreshMcpTools(signature, key));
      return;
    }

    // Nothing stored for this set of apps, so this one turn waits.
    await this.#refreshMcpTools(signature, key);
  }

  async #refreshMcpTools(signature: string, key: string): Promise<void> {
    try {
      const specs = await listMcpTools(this.#servers);
      // An empty list means every server failed; keeping what we had beats
      // taking the agent's tools away because somebody's API blipped.
      if (specs.length === 0 && this.#toolsFor === signature) return;

      await this.ctx.storage.put(key, specs);
      this.registry.install(
        integrationExtension(() => this.#servers, toRegistrations(this.#servers, specs)),
      );
      this.#toolsFor = signature;
    } catch (error) {
      // The apps stay listed in the prompt with no tools behind them, which
      // is better than a turn that cannot start.
      console.error("Could not register app tools", error);
    }
  }

  /** The shared drive, once this object knows whose it is. */
  #drive(): Drive | null {
    return this.#scope ? new Drive(this.env.DRIVE, this.#scope.userId) : null;
  }

  /**
   * What the task tools need to act for this account.
   *
   * Null until a request has brought the scope and the key: an object woken
   * by an alarm has neither, which is why the scheduled path below builds
   * its own rather than reading this.
   */
  #taskContext(): TaskContext | null {
    if (!this.#scope || !this.#config) return null;
    return {
      env: this.env,
      userId: this.#scope.userId,
      agent: {
        id: this.#scope.agentId,
        title: this.#name,
        avatarShape: this.#avatar?.shape ?? null,
        avatarColour: this.#avatar?.colour ?? null,
      },
      instructions: `You are ${this.#name}.`,
      soul: this.files.read(SOUL),
      config: this.#config,
    };
  }

  /**
   * How the task tools start work and set alarms.
   *
   * A method rather than a field: `registry` is a field initialiser that
   * needs this, and fields initialise in declaration order — a launcher
   * declared below it does not exist yet when it runs. Methods are on the
   * prototype before any of that happens.
   */
  #launcher(): TaskLauncher {
    return {
      run: async (context, taskId, description, goal) => {
        await startTask(this.env, context, taskId, description, goal);
      },
      schedule: async (cron, scheduleId) => {
        const set = await this.scheduler.set(cron, "runScheduledTask", { scheduleId });
        return { ref: set.id, nextRunAt: set.time ? new Date(set.time * 1000) : null };
      },
      unschedule: async (ref) => {
        await this.scheduler.cancel(ref);
      },
    };
  }

  /**
   * A task this agent started has finished.
   *
   * Two things happen, and the order matters. The report goes into the
   * transcript as an entry of its own, so the thread shows a card where the
   * task landed — then the model is asked to answer it, and whatever it says
   * becomes an ordinary message in the conversation. From the person's side
   * the agent simply comes back and tells them how it went.
   *
   * Self-sufficient like the scheduled path: the report carries the account
   * and the agent id, and the key is unsealed from D1, because a task
   * finishing at 04:00 reaches an object with nothing in memory.
   */
  async taskFinished(report: TaskReport): Promise<void> {
    await this.#remember();

    const config = await configForAgent(this.env, report.userId, report.agentId);
    if (!config) {
      console.error(`Task ${report.shortId} could not report back: no usable model key.`);
      return;
    }
    this.#apiKey = config.apiKey;
    this.#config = config;
    this.#scope ??= { userId: report.userId, agentId: report.agentId };

    const session = this.harness.session();
    await session.setModel(this.#model(config));

    const receipt = await session.submit(composeReport(report), {
      entry: {
        kind: TASK_ENTRY_KIND,
        data: {
          taskId: report.taskId,
          shortId: report.shortId,
          description: report.description,
          status: report.status,
        },
      },
    });

    // The card is in the transcript now; show it before the model answers.
    await this.#broadcast();
    await this.#publish({ awaitingReply: true });

    try {
      await session.wait(receipt.operationId);
    } catch (error) {
      /*
       * A run that fails leaves no trace otherwise: the `finally` below
       * clears the typing state, the transcript still ends on the person's
       * message, and the throw dies unheard inside `waitUntil`. From the
       * outside the chat simply stops answering.
       */
      console.error("The run failed", error);
    } finally {
      // The run is over: there is nothing being done any more.
      this.#announce(null);
      await this.#broadcast();
      const reply = await this.#lastReply();
      await this.#publish({
        awaitingReply: false,
        unseen: true,
        ...(reply ? { lastReply: reply } : {}),
      });
    }
  }

  /**
   * Drop one of this agent's alarms.
   *
   * Called by the API when somebody deletes a schedule in the UI: the row is
   * the app's record of it, but the alarm lives here, and only this object
   * can cancel it.
   */
  async cancelSchedule(ref: string): Promise<void> {
    await this.scheduler.cancel(ref);
  }

  /**
   * A cron has fired.
   *
   * Nothing is in memory: no key, no scope, possibly not even the name. So
   * everything is read back from D1 — including who this is for. The
   * schedule row carries its own `userId` and `agentId`, which is what lets
   * this run without the object having been woken by a request first; an
   * earlier version read the in-memory scope and silently did nothing on
   * every object that had been evicted since it was set.
   *
   * The key is unsealed from D1 with the Worker's secret, which is the whole
   * reason the unsealed one is never persisted and the sealed one always is.
   */
  async #runScheduled(scheduleId: string): Promise<void> {
    const schedule = await scheduleById(this.env, scheduleId);
    // Deleted between the alarm being set and it firing.
    if (!schedule) return;

    const config = await configForAgent(this.env, schedule.userId, schedule.agentId);
    if (!config) {
      console.error(`Schedule ${scheduleId} could not run: no usable model key.`);
      await touchSchedule(this.env, schedule.id, { lastRunAt: new Date() });
      return;
    }

    const face = {
      id: schedule.agentId,
      title: schedule.agentTitle,
      avatarShape: schedule.agentShape,
      avatarColour: schedule.agentColour,
    };

    const task = await createTask(this.env, {
      userId: schedule.userId,
      agent: face,
      description: schedule.description,
      instructions: schedule.instructions,
      scheduleId: schedule.id,
    });

    await startTask(
      this.env,
      {
        env: this.env,
        userId: schedule.userId,
        agent: face,
        instructions: `You are ${schedule.agentTitle}.`,
        soul: this.files.read(SOUL),
        config,
      },
      task.id,
      schedule.description,
      schedule.instructions,
    );

    const next = await this.scheduler.get(schedule.scheduleRef ?? "");
    await touchSchedule(this.env, schedule.id, {
      lastRunAt: new Date(),
      nextRunAt: next?.time ? new Date(next.time * 1000) : null,
    });
  }

  /**
   * Create the conversation and put the opening line in it.
   *
   * The greeting is written into the transcript rather than generated: it is
   * the same sentence every time, and spending a model call on it would make
   * opening a chat slow and cost money to say something already known.
   */
  async start(
    config: AgentConfig,
    scope: AgentScope,
    name: string,
    instructions: string,
  ): Promise<AgentMessage[]> {
    this.#apiKey = config.apiKey;
    this.#config = config;
    this.#name = name;
    this.#scope = scope;
    this.ctx.storage.put("name", name);
    this.ctx.storage.put("scope", scope);

    // Seeded, not written: a restart must never overwrite a soul the agent
    // has since made its own.
    this.files.seed("SOUL.md", defaultSoul(name));
    this.files.seed("MEMORY.md", defaultMemory(name));

    const greeting: ConversationInit = async (tx, conversationId) => {
      await tx.appendEntry(AssistantEntry, conversationId, {
        model: [
          {
            role: "assistant",
            content: [{ type: "text", text: GREETING }],
            api: "anthropic-messages",
            provider: config.provider,
            model: config.model,
            usage: NO_USAGE,
            stopReason: "stop",
            timestamp: Date.now(),
          },
        ],
      });
    };

    const { session } = await this.harness.root({
      agent: { instructions },
      init: greeting,
    });
    await session.setModel(this.#model(config));

    await this.#publish({ lastReply: previewOf(GREETING), awaitingReply: false });

    return this.messages();
  }

  /**
   * Accept a message and let the run happen behind it.
   *
   * `submit()` returns once Pi has durably stored the input, before the model
   * is called, so the request that carried it can answer at once. The answer
   * reaches the browser over the socket instead of down a held-open request —
   * which is also what lets a second tab see it.
   */
  async send(
    config: AgentConfig,
    scope: AgentScope,
    input: AgentInput,
  ): Promise<{ accepted: true }> {
    this.#apiKey = config.apiKey;
    this.#config = config;
    this.#scope = scope;

    /*
     * Say we are thinking before doing any of the thinking.
     *
     * Everything below here — remembering, loading the apps, registering
     * their tools — happens before the transcript changes, and until it
     * does the chat list has no reason to show anything. That left a gap
     * between pressing send and the agent looking alive, and the gap was
     * made of our own setup rather than the model.
     */
    await this.#publish({ awaitingReply: true });

    await this.#remember();
    await this.#loadServers();

    const session = this.harness.session();
    await session.setModel(this.#model(config));

    /*
     * A message is two different things to two readers.
     *
     * The model needs the quote and the attachment paths inline, or it cannot
     * tell which message is being answered or that there is a file to go and
     * read. The UI wants them apart from the text: the quote as its own chip,
     * the attachments as their own. So the model gets the composed version
     * and the entry carries the parts, rather than the UI trying to unpick a
     * quote and a file list back out of one string.
     */
    const attachments = input.attachments ?? [];
    const composed = compose(input.text, input.replyTo, attachments);
    const receipt =
      input.replyTo || attachments.length > 0
        ? await session.submit(composed, {
            entry: {
              kind: ENTRY_KIND,
              data: { excerpt: input.replyTo ?? null, body: input.text, attachments },
            },
          })
        : await session.submit(input.text);

    // The user's own message is in the transcript now; say so before the
    // model has said anything.
    await this.#broadcast();
    // The transcript ends on something we said, which is what the list shows
    // as "Typing…".
    await this.#publish({ awaitingReply: true });

    this.ctx.waitUntil(
      (async () => {
        try {
          await session.wait(receipt.operationId);
        } catch (error) {
          // As above: without this the reason dies inside `waitUntil`.
          console.error("The run failed", error);
        } finally {
          // Both either way: a run that failed still changed the transcript,
          // a client waiting on a reply needs to stop, and a list left on
          // "Typing…" for a run that is over would stay there forever.
          this.#announce(null);
          await this.#broadcast();
          const reply = await this.#lastReply();
          await this.#publish({
            awaitingReply: false,
            unseen: true,
            ...(reply ? { lastReply: reply } : {}),
          });
        }
      })(),
    );

    return { accepted: true };
  }

  /**
   * A client watching this chat.
   *
   * Hibernatable sockets, so a connected client does not pin the object in
   * memory: the runtime holds them while it sleeps and hands them back on
   * the next event.
   */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);

    // The first frame is the transcript as it stands, so a client that
    // connects mid-conversation is not waiting for the next change to have
    // anything to show.
    server.send(JSON.stringify({ type: "transcript", messages: await this.messages() }));
    // And what is happening, if anything is: a client joining mid-run would
    // otherwise see a bare spinner until the next tool call.
    if (this.#action !== null) {
      server.send(JSON.stringify({ type: "activity", action: this.#action }));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * A client went away.
   *
   * The only job here is to not take the object down with it. An uncaught
   * throw in a Durable Object handler resets the object, and a reset kills
   * whatever `waitUntil` was running — which in practice meant a person's
   * message was accepted, the agent started work, a socket closed, and the
   * reply never came. The chat looked stuck with nothing in the transcript
   * to explain it.
   *
   * The throw was `socket.close(code)` echoing a code the runtime refuses.
   * 1006 is the famous one, but every reserved code in 1000-2999 except
   * 1000 is rejected too, and 1005 arrives routinely when a browser tab is
   * closed. So only a genuinely echoable code is echoed, and the whole
   * thing is wrapped: nothing about a client leaving is worth a reply for.
   */
  override async webSocketClose(socket: WebSocket, code: number) {
    // 1000, or the application range. Anything else becomes a normal close.
    const echoable = code === 1000 || (code >= 3000 && code <= 4999);
    try {
      socket.close(echoable ? code : 1000);
    } catch {
      // Already closed, or a code the runtime still dislikes. Either way
      // the socket is gone and there is nothing left to do about it.
    }
  }

  /**
   * Keep the chat list's copy of the last reply in step.
   *
   * The list renders every chat at once, so it cannot ask each object what
   * its transcript ends with — the preview has to be somewhere one query can
   * reach. This object is the only writer of those two columns, which is why
   * it can set them without reading them first.
   *
   * Written after the broadcast rather than before it: the open chat already
   * has the message over its socket, and a list that is a moment behind is a
   * much smaller problem than a reply that waited on a D1 round trip.
   */
  async #publish(patch: { lastReply?: string; awaitingReply: boolean; unseen?: boolean }) {
    const chatId = this.#scope?.agentId;
    if (!chatId) return;

    const { unseen, ...fields } = patch;
    /*
     * Every reply counts as unread, and the open thread clears it.
     *
     * The obvious alternative — ask whether this chat has a live socket, and
     * only count a reply nobody was watching — does not work: hibernatable
     * sockets outlive the tab that opened one, so a chat closed minutes ago
     * still reports a connection and its replies would never be counted.
     * Measured, not assumed: the object reported a socket while the browser
     * sat on another page entirely.
     *
     * So the counting is unconditional and the clearing is explicit. The
     * thread marks itself read as each message lands, which is a fact about
     * what is on screen rather than a guess from what is connected.
     */
    try {
      await getDatabase(this.env.DB)
        .update(chats)
        .set(unseen ? { ...fields, unread: sql`${chats.unread} + 1` } : fields)
        .where(eq(chats.id, chatId));
    } catch (error) {
      // A preview that failed to save is a stale line in a list. It must not
      // fail the run that produced the reply.
      console.error("Could not publish the chat preview", error);
    }
  }

  /** The newest thing the agent said, as one line for the list. */
  async #lastReply(): Promise<string | undefined> {
    const messages = await this.messages();
    const reply = messages.findLast((message) => message.role === "assistant");
    return reply ? previewOf(reply.body) : undefined;
  }

  /**
   * What the agent is doing right now, pushed as it happens.
   *
   * A separate frame from the transcript because it is a different kind of
   * thing: the transcript is state, this is a moment. It is never stored
   * and never replayed — a client that misses one has lost nothing, and the
   * next call or the end of the run will correct it.
   *
   * Coalesced to the socket directly rather than through `#broadcast`,
   * which sends the whole message list: a tool call every few hundred
   * milliseconds does not need the transcript re-sent with it.
   */
  #action: string | null = null;

  #announce(action: string | null) {
    if (action === this.#action) return;
    this.#action = action;

    const frame = JSON.stringify({ type: "activity", action });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(frame);
      } catch {
        // A socket that has gone away is not worth failing a run for.
      }
    }
  }

  async #broadcast() {
    const frame = JSON.stringify({ type: "transcript", messages: await this.messages() });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(frame);
      } catch {
        // A socket that has gone away is not an error worth failing a run for.
      }
    }
  }

  /**
   * Throw away everything this agent owns.
   *
   * Pi's transcript, the compaction history, SOUL.md, MEMORY.md and the
   * notes all live in this object's own SQLite, so none of it goes when the
   * chat's row in D1 does — the object would simply sit there, unreachable,
   * holding a conversation nobody can open. `deleteAll` is what actually
   * makes a deleted chat deleted.
   */
  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.#apiKey = undefined;
    this.#scope = undefined;
    this.#name = "an agent";
  }

  /**
   * The transcript, mapped to what the chat UI renders.
   *
   * `entries()` rather than `session().messages()`: that one stops at the
   * newest reset, and a reset is how a context that cannot be sent any more
   * gets cleared — so reading it would leave the person looking at an
   * emptied chat. Newest first, then reversed, so a long chat keeps its
   * most recent messages rather than its first.
   */
  async messages(): Promise<AgentMessage[]> {
    const page = await this.harness.session().entries({ order: "descending" }, TRANSCRIPT_LIMIT);
    return page.items.toReversed().flatMap(toMessages);
  }

  /** After an eviction the fields are back to their defaults; storage is not. */
  async #remember() {
    if (this.#name === "an agent") {
      const stored = await this.ctx.storage.get<string>("name");
      if (stored) this.#name = stored;
    }
    if (!this.#scope) {
      this.#scope = await this.ctx.storage.get<AgentScope>("scope");
    }
  }

  #model(config: AgentConfig) {
    const models = createModels({ credentials: this.#credentials });
    models.setProvider(anthropicProvider());
    const model = models.getModel(config.provider, config.model);
    if (!model) throw new Error(`Unknown model ${config.provider}/${config.model}`);
    return model;
  }
}

const NO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * Pi's entries are a transcript, not a chat UI: one entry can hold several
 * messages, and a message can hold text beside tool calls and reasoning. The
 * UI wants the text, so that is what this pulls out — tool calls will need
 * their own shape here when there are tools to call.
 */
function toMessages(entry: EntryRecord): AgentMessage[] {
  const messages = (entry.model ?? []) as {
    role?: string;
    content?: unknown;
    timestamp?: number;
  }[];

  /*
   * A task reporting back is not a message: the person did not write it and
   * should not see it as though they had. The entry becomes one card, and
   * the composed text it carries stays where only the model reads it.
   */
  if (entry.kind === TASK_ENTRY_KIND) {
    const card = entry.data as {
      taskId?: string;
      shortId?: string;
      description?: string;
      status?: "done" | "failed";
    } | null;
    const when = messages.find((message) => message.timestamp)?.timestamp ?? Date.now();
    return [
      {
        id: `${String(entry.id)}:task`,
        role: "event" as const,
        body: card?.description ?? "A task finished",
        replyTo: null,
        attachments: [],
        task: {
          taskId: card?.taskId ?? "",
          shortId: card?.shortId ?? "",
          description: card?.description ?? "A task finished",
          status: card?.status ?? "done",
        },
        createdAt: when,
      },
    ];
  }

  // An entry this app wrote keeps the quote and the attachments apart from
  // the text; Pi's own entries have none of them and fall back to the message
  // as it was sent to the model.
  const annotation =
    entry.kind === ENTRY_KIND || entry.kind === LEGACY_ENTRY_KIND
      ? (entry.data as {
          excerpt?: string | null;
          body?: string;
          attachments?: string[];
        } | null)
      : null;

  return messages.flatMap((message, index) => {
    const role = message.role === "assistant" ? "assistant" : "user";
    if (message.role !== "assistant" && message.role !== "user") return [];

    const body = annotation?.body ?? textOf(message.content);
    if (!body) return [];

    return [
      {
        id: `${String(entry.id)}:${index}`,
        role,
        body,
        replyTo: annotation?.excerpt ?? null,
        attachments: annotation?.attachments ?? [],
        createdAt: message.timestamp ?? Date.now(),
      } satisfies AgentMessage,
    ];
  });
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" && part !== null && (part as { type?: string }).type === "text",
    )
    .map((part) => part.text)
    .join("")
    .trim();
}
