import { cache } from "react";
import { headers } from "next/headers";

export type PeerKind = "person" | "bot";

export type Chat = {
  id: string;
  title: string;
  peerKind: PeerKind;
  peerImage: string | null;
  provider: ProviderId | null;
  model: string | null;
  avatarShape: number | null;
  avatarColour: number | null;
  /**
   * The agent's last reply, as one line, and whether it owes us another.
   * Written by the agent itself so the list can show a preview per row
   * without waking every chat to ask what its transcript ends with.
   */
  lastReply: string | null;
  awaitingReply: boolean;
  /** Replies the person has not seen. Zero while the chat is open. */
  unread: number;
  createdAt: number;
  updatedAt: number;
};

/** `event` is not something anybody said — a task reporting back. */
export type MessageRole = "user" | "assistant" | "event";

export type Message = {
  id: string;
  role: MessageRole;
  body: string;
  /** The message this one answers, as a short excerpt. */
  replyTo: string | null;
  /** Drive paths of files sent with the message, home-relative. */
  attachments: string[];
  /** Present on an `event`: the task this card is about. */
  task?: { taskId: string; shortId: string; description: string; status: "done" | "failed" };
  createdAt: number;
};

/** The fields Better Auth's get-session actually returns, and no more. */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Server-side reads go straight to the Worker. The `/api` rewrite in
 * `next.config.ts` is for the browser — a relative URL has no origin to
 * resolve against here.
 */
const apiBase = process.env.CLOUDFARM_API ?? "http://localhost:8787";

/**
 * The session lives in a cookie the browser sent to Next, so a server-side
 * call to the Worker has to carry it along; without this every request from
 * a server component is anonymous.
 */
async function call(path: string) {
  const cookie = (await headers()).get("cookie") ?? "";
  return fetch(`${apiBase}${path}`, { headers: { cookie }, cache: "no-store" });
}

export async function getUser(): Promise<SessionUser | null> {
  try {
    const response = await call("/api/auth/get-session");
    if (!response.ok) return null;
    const body = (await response.json()) as { user: SessionUser } | null;
    return body?.user ?? null;
  } catch {
    // A down API is the normal state before `pnpm --filter @cloudfarm/api dev`.
    return null;
  }
}

/**
 * Every chat on the account, newest activity first.
 *
 * `cache` so the list panel and the Chat index — which both need it, in the
 * same render — cost one request between them rather than two. It dedupes
 * per request only, so this is not a stale-data risk: the next navigation
 * fetches again.
 */
export const listChats = cache(async (): Promise<Chat[]> => {
  const response = await call("/api/chats");
  if (!response.ok) return [];
  const body = (await response.json()) as { chats: Chat[] };
  return body.chats;
});

export type ChatThread = { chat: Chat; messages: Message[] };

/** Null means the chat does not exist, or belongs to someone else. */
export async function getChat(chatId: string): Promise<ChatThread | null> {
  const response = await call(`/api/chats/${chatId}/messages`);
  if (!response.ok) return null;
  return (await response.json()) as ChatThread;
}

export type ProviderId = "openai" | "anthropic" | "moonshot";

/** What the server will tell the browser about a stored key — never the key. */
export type ProviderSummary = {
  id: ProviderId;
  label: string;
  docs: string;
  configured: boolean;
  hint: string | null;
  updatedAt: number | null;
};

export async function listProviders(): Promise<ProviderSummary[]> {
  const response = await call("/api/settings/providers");
  if (!response.ok) return [];
  const body = (await response.json()) as { providers: ProviderSummary[] };
  return body.providers;
}

export type Connection = { id: string; label: string; kind: string };

export async function listConnections(): Promise<Connection[]> {
  const response = await call("/api/settings/connections");
  if (!response.ok) return [];
  const body = (await response.json()) as { connections: Connection[] };
  return body.connections;
}

/** One row in the file manager. Folders have no size and no type. */
export type DriveEntry = {
  name: string;
  /** Home-relative, which is what every drive route takes as its `path`. */
  path: string;
  kind: "folder" | "file";
  size: number;
  updatedAt: number | null;
  contentType: string | null;
};

/** What every path in the drive comes back with, folder or file. */
type DriveNodeBase = {
  /** Home is `""`. */
  path: string;
  /** Home down to what is open, for the breadcrumb. */
  trail: { name: string; path: string }[];
};

export type DriveFolder = DriveNodeBase & { entries: DriveEntry[] };

export type DriveFile = DriveNodeBase & { file: DriveEntry };

/**
 * A path in the drive is one or the other, and the response says which.
 *
 * Discriminated on the body rather than on a `kind` field because that is
 * what the server can state without ambiguity: it either listed a folder or
 * it stat'd a file.
 */
export type DriveNode = DriveFolder | DriveFile;

export function isDriveFile(node: DriveNode): node is DriveFile {
  return "file" in node;
}

/**
 * Whatever is at `path`: a folder with its contents, or one file.
 *
 * Null is a path that could not be read at all — a signed-out session or a
 * Worker that is down. A folder that simply has nothing in it comes back with
 * an empty `entries`, which is a different thing and shown differently.
 */
export async function getDriveNode(path: string): Promise<DriveNode | null> {
  const response = await call(`/api/drive?path=${encodeURIComponent(path)}`);
  if (!response.ok) return null;
  return (await response.json()) as DriveNode;
}

/** What the storage meter reads. The limit comes from the server, not here. */
export type DriveUsage = { used: number; files: number; limit: number };

export async function getDriveUsage(): Promise<DriveUsage | null> {
  const response = await call("/api/drive/usage");
  if (!response.ok) return null;
  return (await response.json()) as DriveUsage;
}

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/** One row of the task list. */
export type TaskSummary = {
  id: string;
  shortId: string;
  description: string;
  status: TaskStatus;
  agentId: string;
  agentTitle: string;
  agentShape: number | null;
  agentColour: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
};

/** A standing instruction, shaped so one list can show both. */
export type ScheduleSummary = {
  id: string;
  shortId: string;
  description: string;
  cron: string;
  agentId: string;
  agentTitle: string;
  agentShape: number | null;
  agentColour: number | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  createdAt: number;
};

export type TaskFilter = "all" | "active" | "done" | "failed" | "scheduled";

export type TaskCounts = Record<"active" | "done" | "failed" | "scheduled", number>;

export type TaskPage = {
  filter: TaskFilter;
  counts: TaskCounts;
  tasks: TaskSummary[];
  schedules: ScheduleSummary[];
};

export async function listTasks(filter: string): Promise<TaskPage | null> {
  const response = await call(`/api/tasks?filter=${encodeURIComponent(filter)}`);
  if (!response.ok) return null;
  return (await response.json()) as TaskPage;
}

/** One event in a task's log: something said, or a tool called. */
export type TaskEvent = {
  id: string;
  kind: "message" | "tool";
  role: "user" | "assistant";
  text: string;
  tool?: {
    name: string;
    input: string;
    output: string;
    failed: boolean;
    /** How long it ran. Null while it is still running, or on old results. */
    durationMs: number | null;
  };
  at: number;
};

export type TaskDetail = {
  task: TaskSummary & { instructions: string; outcome: string | null; scheduleId: string | null };
  events: TaskEvent[];
};

export async function getTask(taskId: string): Promise<TaskDetail | null> {
  const response = await call(`/api/tasks/${taskId}`);
  if (!response.ok) return null;
  return (await response.json()) as TaskDetail;
}

/** One integration in the catalog, with this account's state for it. */
export type IntegrationState = {
  id: string;
  name: string;
  tagline: string;
  category: string;
  authKind: "open" | "apiKey" | "oauth";
  docs: string;
  keyLabel?: string;
  keyPlaceholder?: string;
  keyOptional?: boolean;
  prerequisite?: string;
  connected: boolean;
  /** `pending` is an OAuth round trip that was started and never came back. */
  status: "connected" | "pending" | null;
  hint: string | null;
  connectedAt: number | null;
};

/** A shelf of the catalog, with how much is on it today. */
export type CategoryState = {
  id: string;
  label: string;
  blurb: string;
  icon: string;
  count: number;
};

/** An MCP server somebody added by URL, rather than picked off the catalog. */
export type CustomServerState = {
  id: string;
  name: string;
  url: string;
  authKind: "none" | "apiKey" | "headers" | "oauth";
  status: "connected" | "pending";
  hint: string | null;
  connectedAt: number;
};

export type IntegrationsPage = {
  integrations: IntegrationState[];
  categories: CategoryState[];
  servers: CustomServerState[];
};

export async function listIntegrations(): Promise<IntegrationsPage | null> {
  const response = await call("/api/integrations");
  if (!response.ok) return null;
  return (await response.json()) as IntegrationsPage;
}
