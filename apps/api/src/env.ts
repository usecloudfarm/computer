import type { ChatAgent } from "./agent.js";
import type { TaskAgent } from "./task-agent.js";
import type { Auth } from "./auth.js";

/**
 * What the Worker is given. `DB` comes from wrangler.jsonc; the two auth
 * values come from `vars` there and from `.dev.vars` / `wrangler secret`.
 */
export type Bindings = {
  DB: D1Database;
  /**
   * Every account's home directory. One bucket, keyed `u/<userId>/<path>`;
   * see src/drive.ts.
   */
  DRIVE: R2Bucket;
  CHAT_AGENT: DurableObjectNamespace<ChatAgent>;
  /** One per task: the sub-agent that carries it out. See src/task-agent.ts. */
  TASK_AGENT: DurableObjectNamespace<TaskAgent>;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  /** Seals provider API keys at rest. See src/secrets.ts. */
  CREDENTIALS_SECRET: string;
};

export type Env = {
  Bindings: Bindings;
};

export type Session = Auth["$Infer"]["Session"];
