import { DurableObject } from "cloudflare:workers";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { createToolSearchExtension } from "@earendil-works/pi-durable/tool-search";
import { createInlineCodemodeSandbox } from "@earendil-works/pi-codemode/cloudflare";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import { driveSection, driveTools } from "./agent-drive.js";
import { integrationExtension, mcpTools } from "./agent-integrations.js";
import { shellTools } from "./agent-shell.js";
import { connectedServers } from "./integrations/store.js";
import type { ConnectedServer } from "./integrations/store.js";
import { Drive } from "./drive.js";
import { markTask, shortIdOf } from "./task-store.js";
import type { AgentConfig } from "./agent.js";
import type { Bindings } from "./env.js";

/**
 * One task, run by a sub-agent of the agent that asked for it.
 *
 * It is the same agent in every way that shows: the same name, the same
 * soul, the same drive, the same corner of it to work in. What differs is
 * that it has a goal instead of a conversation. Nobody is going to answer
 * it, so the prompt says so plainly — an agent that ends its turn with a
 * question has failed the task, and telling it that up front is the only
 * thing that reliably stops it.
 *
 * A Durable Object per task, rather than a job on the parent: a task's
 * transcript is its own record, it must survive the chat being deleted, and
 * two tasks running at once should not be sharing one object's thread.
 */

/** Everything a run needs that is not the model key. */
export type TaskSpec = {
  taskId: string;
  userId: string;
  /** The chat whose agent asked for this. Also its corner of the drive. */
  agentId: string;
  name: string;
  /** The parent's Pi instructions, verbatim. */
  instructions: string;
  /** The parent's SOUL.md, which is always in its prompt and so in this one. */
  soul: string | null;
  description: string;
  /** The prompt written for this task. */
  goal: string;
};

/** One line of the log the task details panel shows. */
export type TaskEvent = {
  id: string;
  kind: "message" | "tool";
  role: "user" | "assistant";
  /** Prose for a message; the tool's name for a tool call. */
  text: string;
  /**
   * Present on a tool event: what it was given, what it answered, and how
   * long it ran. `durationMs` is Pi's own measurement, taken with a
   * monotonic clock; it is absent on results stored before Pi recorded it.
   */
  tool?: {
    name: string;
    input: string;
    output: string;
    failed: boolean;
    durationMs: number | null;
  };
  at: number;
};

export class TaskAgent extends DurableObject<Bindings> {
  /** Held for one run, never written down. See ChatAgent for why. */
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

  /** Restored from storage after an eviction, like ChatAgent's name. */
  #spec: TaskSpec | undefined;

  registry = this.#buildRegistry();

  harness = new PiHarness({
    harness: ({ storage, context, onWake }) => {
      const models = createModels({
        credentials: this.#credentials,
        authContext: { env: async () => undefined, fileExists: async () => false },
      });
      models.setProvider(anthropicProvider());

      return Harness.open(
        storage,
        {
          models,
          registry: this.registry,
          /*
           * A run resumed after eviction has an empty `#servers` and no app
           * tools registered, so the wake kicks off the load. It cannot be
           * awaited — `onWake` is synchronous — so a resumption that reaches
           * a tool call before the load lands will not see the apps until
           * the next one. The common case, waking between turns, is covered.
           */
          onWake: (wake) => {
            void this.#loadServers();
            onWake?.(wake);
          },
          settings: {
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

  lifecycle = Lifecycle.install(this).use(this.harness);

  #buildRegistry() {
    const registry = createRegistry();
    registry.install({
      name: "cloudfarm-task",
      tools: [
        ...driveTools(() => this.#drive()),
        /*
         * The shell too, not only because the chat agent has it: it is what
         * replaced `list_drive`, `write_drive_file` and `delete_drive_file`,
         * and a task that could not list or write a file would be worse off
         * than before.
         */
        ...shellTools(
          () => (this.#spec ? this.env : null),
          () => this.#spec?.userId ?? null,
          () => this.#spec?.agentId ?? "unknown",
        ),
      ],
      sections: [
        {
          key: "identity",
          render: () =>
            this.#spec
              ? [
                  `You are ${this.#spec.name}, an agent in a chat application called cloudfarm.`,
                  "",
                  "You are not in a conversation right now. You have been given one",
                  "task to carry out on your own, and there is nobody to reply to you:",
                  "the person who set it is not watching, and anything you ask will go",
                  "unanswered.",
                  "",
                  "So: do not ask questions, do not offer options, and do not stop to",
                  "confirm. Where something is ambiguous, choose the reading a",
                  "reasonable colleague would and say which one you chose. Where you",
                  "truly cannot proceed, stop and say exactly what blocked you — that",
                  "is a finished task too, and a far better answer than a question.",
                  "",
                  "Your last message is the whole report. Write it for somebody who",
                  "will read it hours later with no memory of the task: what you did,",
                  "what you found, where you put anything you made.",
                  "",
                  // Sections render on every request, so this is the time now
                  // rather than the time the task was created. A scheduled
                  // task has no other way to know when it is: there is no
                  // clock tool, and inventing one so a task could ask for the
                  // time would be a tool call to answer something the prompt
                  // can simply state.
                  `The time is ${new Date().toISOString()} (UTC).`,
                ].join("\n")
              : undefined,
        },
        {
          // The soul is in the parent's prompt on every turn, so it is in
          // this one too. That is what makes the sub-agent the same agent.
          key: "soul",
          render: () => this.#spec?.soul ?? undefined,
        },
        {
          key: "drive",
          render: () => driveSection(() => this.#spec?.agentId ?? "unknown"),
        },
        {
          key: "goal",
          render: () => (this.#spec ? ["Your task:", "", this.#spec.goal].join("\n") : undefined),
        },
      ],
    });

    /*
     * The same apps the parent has, found the same way.
     *
     * A task is the parent agent doing a longer piece of work unattended,
     * and the work most worth offloading — research, going through a
     * mailbox — is exactly the work that needs these. Without them a
     * sub-agent does not report that it cannot do the job; it does the job
     * badly with a drive and nothing else.
     *
     * Tools arrive once `#loadServers` has run, which re-installs this
     * extension in place.
     */
    registry.install(integrationExtension(() => this.#servers));
    registry.install(createToolSearchExtension());

    /*
     * Code mode, so a long task can do in one script what would otherwise
     * be a dozen round trips through the model.
     */
    registry.install(createCodemodeExtension({ sandbox: createInlineCodemodeSandbox() }));

    return registry;
  }

  #drive(): Drive | null {
    return this.#spec ? new Drive(this.env.DRIVE, this.#spec.userId) : null;
  }

  /**
   * The apps this account has connected, as the parent agent sees them.
   *
   * A task is the parent doing a longer piece of work, so it reaches the
   * same tools. Loaded once per object rather than per run: a task object
   * runs one task, and the connections cannot change underneath it in the
   * minutes that takes.
   */
  #servers: ConnectedServer[] = [];

  /** Guards against two wakeups loading at once, and against reloading. */
  #loading: Promise<void> | undefined;

  async #loadServers(): Promise<void> {
    this.#loading ??= this.#doLoadServers();
    await this.#loading;
  }

  async #doLoadServers(): Promise<void> {
    // An object woken after eviction has no spec in memory yet.
    this.#spec ??= await this.ctx.storage.get<TaskSpec>("spec");
    if (!this.#spec) return;
    try {
      this.#servers = await connectedServers(this.env, this.#spec.userId);
    } catch (error) {
      // A failure here costs the task its apps, not the task.
      console.error("Could not load connected apps for a task", error);
      this.#servers = [];
      return;
    }

    try {
      const tools = await mcpTools(this.#servers);
      this.registry.install(integrationExtension(() => this.#servers, tools));
    } catch (error) {
      console.error("Could not register app tools for a task", error);
    }
  }

  /**
   * Start the task, and answer before it is done.
   *
   * The model loop can run for minutes; the request that asked for the task
   * must not wait on it. So this stores the goal, says it has begun, and
   * finishes the run in `waitUntil` — exactly as a chat message does.
   */
  async begin(config: AgentConfig, spec: TaskSpec): Promise<{ accepted: true }> {
    this.#apiKey = config.apiKey;
    this.#spec = spec;
    await this.ctx.storage.put("spec", spec);

    // Before the first request, so the apps' tools are registered and
    // `tool_search` can find them on the opening turn rather than the second.
    await this.#loadServers();

    const { session } = await this.harness.root({ agent: { instructions: spec.instructions } });
    await session.setModel(this.#model(config));

    await markTask(this.env, spec.taskId, { status: "running" });
    const receipt = await session.submit(spec.goal);

    this.ctx.waitUntil(
      (async () => {
        let status: "done" | "failed" = "done";
        let outcome = "";
        try {
          await session.wait(receipt.operationId);
          const events = await this.events();
          const report = events.findLast(
            (event) => event.kind === "message" && event.role === "assistant",
          );
          outcome = report?.text ?? "Finished without a closing report.";
        } catch (error) {
          status = "failed";
          outcome = error instanceof Error ? error.message : "The run failed.";
        }

        await markTask(this.env, spec.taskId, { status, outcome });
        await this.#reportBack(spec, status, outcome);
      })(),
    );

    return { accepted: true };
  }

  /**
   * Tell the agent that asked for this how it went.
   *
   * A task is work the agent delegated to itself, so finishing silently
   * would leave the conversation it came from with no idea it ever
   * happened — the person would have to go and look at the Tasks page. This
   * hands the report back, and the parent decides what to say about it.
   *
   * Best effort: a parent whose chat has since been deleted is a reason to
   * log and move on, not to fail a task that has already done its work.
   */
  async #reportBack(spec: TaskSpec, status: "done" | "failed", outcome: string): Promise<void> {
    try {
      const parent = this.env.CHAT_AGENT.get(this.env.CHAT_AGENT.idFromName(spec.agentId));
      await parent.taskFinished({
        taskId: spec.taskId,
        shortId: shortIdOf(spec.taskId),
        userId: spec.userId,
        agentId: spec.agentId,
        description: spec.description,
        status,
        outcome,
      });
    } catch (error) {
      console.error(`Task ${spec.taskId} could not report back to ${spec.agentId}`, error);
    }
  }

  /** The spec, for the details panel, after an eviction has cleared the field. */
  async describe(): Promise<TaskSpec | undefined> {
    if (!this.#spec) this.#spec = await this.ctx.storage.get<TaskSpec>("spec");
    return this.#spec;
  }

  /**
   * The whole log: what was said, and every tool that was called.
   *
   * Unlike a chat, a task's tool calls are the interesting part — the report
   * at the end says what happened, and this says how.
   *
   * Pi keeps a call and its result apart, the way the providers do: the call
   * is a `toolCall` part of an assistant message, and the result arrives
   * later as a message of its own with `role: "toolResult"`. A reader wants
   * them as one line, so the calls are indexed by id as they are seen and
   * each result is folded into the call it answers.
   */
  async events(): Promise<TaskEvent[]> {
    const entries = await this.harness.session().messages();
    const events: TaskEvent[] = [];
    const awaitingResult = new Map<string, TaskEvent>();

    for (const entry of entries) {
      for (const [index, message] of ((entry.model ?? []) as ModelMessage[]).entries()) {
        const at = message.timestamp ?? Date.now();
        const id = `${String(entry.id)}:${index}`;

        if (message.role === "toolResult") {
          const call = awaitingResult.get(message.toolCallId ?? "");
          if (call?.tool) {
            call.tool.output = textOf(message.content);
            call.tool.failed = message.isError === true;
            call.tool.durationMs = message.durationMs ?? null;
            continue;
          }
          // A result whose call is not in this window — compaction can drop
          // the call and keep the result. Better shown alone than dropped.
          events.push({
            id,
            kind: "tool",
            role: "assistant",
            text: message.toolName ?? "tool",
            tool: {
              name: message.toolName ?? "tool",
              input: "",
              output: textOf(message.content),
              failed: message.isError === true,
              durationMs: message.durationMs ?? null,
            },
            at,
          });
          continue;
        }

        if (message.role !== "assistant" && message.role !== "user") continue;
        const role = message.role;

        const prose = textOf(message.content);
        if (prose) events.push({ id, kind: "message", role, text: prose, at });

        const parts = Array.isArray(message.content) ? message.content : [];
        for (const [position, part] of parts.entries()) {
          const call = asToolCall(part);
          if (!call) continue;
          const event: TaskEvent = {
            id: `${id}:t${position}`,
            kind: "tool",
            role: "assistant",
            text: call.name,
            tool: {
              name: call.name,
              input: call.input,
              output: "",
              failed: false,
              // Filled in when the result arrives; a call still running has
              // no duration yet.
              durationMs: null,
            },
            at,
          };
          events.push(event);
          awaitingResult.set(call.id, event);
        }
      }
    }

    return events;
  }

  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.#apiKey = undefined;
    this.#spec = undefined;
  }

  #model(config: AgentConfig) {
    const models = createModels({ credentials: this.#credentials });
    models.setProvider(anthropicProvider());
    const model = models.getModel(config.provider, config.model);
    if (!model) throw new Error(`Unknown model ${config.provider}/${config.model}`);
    return model;
  }
}

type ModelMessage = {
  role?: string;
  content?: unknown;
  timestamp?: number;
  /** Present on a `toolResult` message. */
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  durationMs?: number;
};

/**
 * A call the model made.
 *
 * `toolCall` is Pi's own name for it, with the arguments under `arguments` —
 * not the provider wire names (`tool_use`, `input`), which Pi has already
 * normalised away by the time an entry is stored.
 */
function asToolCall(part: unknown): { id: string; name: string; input: string } | null {
  if (typeof part !== "object" || part === null) return null;
  const shape = part as { type?: string; id?: string; name?: string; arguments?: unknown };
  if (shape.type !== "toolCall") return null;
  return {
    id: shape.id ?? "",
    name: shape.name ?? "tool",
    input: stringify(shape.arguments),
  };
}

function stringify(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return String(value);
  }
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
