import { and, eq } from "drizzle-orm";
import { getDatabase } from "./db/index.js";
import { chats, providerKeys } from "./db/schema.js";
import { unseal } from "./secrets.js";
import type { AgentConfig, ChatAgent } from "./agent.js";
import type { Bindings } from "./env.js";
import type { Chat } from "./db/schema.js";

/** The default when a chat does not name one. */
export const DEFAULT_MODEL = "claude-sonnet-5-5";

export type AgentConfigError = { status: 400 | 409; error: string };

/**
 * The agent for a chat. One object per chat id, so a conversation's transcript
 * and its scheduler live together and two chats never share either.
 */
export function agentFor(env: Bindings, chatId: string): DurableObjectStub<ChatAgent> {
  return env.CHAT_AGENT.get(env.CHAT_AGENT.idFromName(chatId));
}

/**
 * Unseal the person's own key for the chat's provider.
 *
 * The Worker does this, not the agent: D1 and the sealing secret are the
 * Worker's, and the key then travels to the object for the length of one
 * call. Nothing writes it down there.
 */
export async function keyFor(
  env: Bindings,
  userId: string,
  chat: Chat,
): Promise<AgentConfig | AgentConfigError> {
  const provider = chat.provider;
  if (!provider) {
    return { status: 400, error: "This chat has no model provider." };
  }
  if (provider !== "anthropic") {
    // Only Anthropic is wired to a Pi provider so far. Saying so beats a
    // confusing failure three layers down.
    return { status: 400, error: `${provider} is not connected yet.` };
  }

  const db = getDatabase(env.DB);
  const [row] = await db
    .select()
    .from(providerKeys)
    .where(and(eq(providerKeys.userId, userId), eq(providerKeys.provider, provider)))
    .limit(1);

  if (!row) {
    return { status: 409, error: `Add an ${provider} API key in Settings first.` };
  }

  return {
    provider,
    model: chat.model ?? DEFAULT_MODEL,
    apiKey: await unseal(env.CREDENTIALS_SECRET, { ciphertext: row.ciphertext, iv: row.iv }),
  };
}

export function isConfigError(value: AgentConfig | AgentConfigError): value is AgentConfigError {
  return "error" in value;
}

/**
 * The model config for an agent, built from nothing but its id.
 *
 * The request-driven paths already hold the chat row and use `keyFor`. This
 * is for the one that does not: a cron firing inside a Durable Object that
 * has just woken with no memory of anything. It reads the chat back, unseals
 * the key, and returns null rather than throwing — a schedule that cannot
 * run is a thing to log, not a crash in an alarm handler.
 */
export async function configForAgent(
  env: Bindings,
  userId: string,
  agentId: string,
): Promise<AgentConfig | null> {
  const db = getDatabase(env.DB);
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, agentId), eq(chats.userId, userId)))
    .limit(1);
  if (!chat) return null;

  const config = await keyFor(env, userId, chat);
  return isConfigError(config) ? null : config;
}
