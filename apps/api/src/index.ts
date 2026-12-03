import { Hono } from "hono";
import { cors } from "hono/cors";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getAuth } from "./auth.js";
import { ChatAgent } from "./agent.js";
import { TaskAgent } from "./task-agent.js";
import { getDatabase } from "./db/index.js";
import { agentFor, DEFAULT_MODEL, isConfigError, keyFor } from "./agent-access.js";
import { mintTicket, readTicket } from "./tickets.js";
import { chats } from "./db/schema.js";
import { Drive } from "./drive.js";
import { drive } from "./drive-routes.js";
import { agentScratch, homePath } from "./drive-paths.js";
import { previewOf } from "./preview.js";
import { taskRoutes } from "./task-routes.js";
import { integrationRoutes } from "./integration-routes.js";
import { requireSession, type AuthedEnv } from "./session.js";
import { settings } from "./settings.js";
import type { Database } from "./db/index.js";

const peer = {
  title: z.string().trim().min(1).max(120),
  peerKind: z.enum(["person", "bot"]),
  peerImage: z.string().url().max(2000).nullable(),
};

const newChat = z
  .object({
    ...peer,
    provider: z.enum(["openai", "anthropic", "moonshot"]),
    model: z.string().trim().min(1).max(80).optional(),
    avatarShape: z.number().int().min(0).max(7).optional(),
    avatarColour: z.number().int().min(0).max(7).optional(),
  })
  .partial({
    title: true,
    peerKind: true,
    peerImage: true,
    model: true,
    avatarShape: true,
    avatarColour: true,
  });
const renameChat = z
  .object(peer)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "Nothing to change.",
  });
const newMessage = z.object({
  body: z.string().trim().min(1).max(10_000),
  /** An excerpt of the message this one answers. */
  replyTo: z.string().trim().min(1).max(300).optional(),
  /**
   * Drive paths of files sent with the message. Checked against the same
   * rules the drive routes use, so a path the agent is told to read is one
   * that could only ever have been inside this account's home.
   */
  attachments: z.array(z.string().max(1024)).max(10).optional(),
});

// The Worker answers on the same paths the browser uses, so Better Auth's
// basePath (/api/auth) is the route it is actually mounted at and the Next
// rewrite is a pass-through rather than a translation.
/**
 * How long a reply may be outstanding before we stop saying the agent is
 * typing.
 *
 * A run lives in the agent's Durable Object, and the thing that clears the
 * flag when it ends is an in-memory waiter. Objects get evicted and workers
 * get redeployed, so that waiter can disappear with the run still marked in
 * flight — and the chat would claim "typing" for ever. Nothing about a model
 * call justifies five minutes of silence, so past that we stop claiming it.
 */
const TYPING_STALE_MS = 5 * 60 * 1000;

/**
 * The model that will actually answer, rather than the column.
 *
 * A chat stores `null` to mean "whatever the default is", which is a fact
 * about this table and not something a reader should have to know. Resolving
 * it here keeps the default in one place — `DEFAULT_MODEL` — while every
 * caller is told the truth.
 */
function withModel<T extends { model: string | null }>(chat: T) {
  return { ...chat, model: chat.model ?? DEFAULT_MODEL };
}

/** Whether a chat is genuinely mid-reply, rather than stuck claiming to be. */
function typing(chat: { awaitingReply: boolean; updatedAt: Date }): boolean {
  return chat.awaitingReply && Date.now() - chat.updatedAt.getTime() < TYPING_STALE_MS;
}

const app = new Hono<AuthedEnv>().basePath("/api");

// The web app proxies /api through Next, so same-origin is the normal case.
// This is for anything calling the Worker directly; `credentials` is on
// because the session is a cookie.
app.use("/*", (c, next) => cors({ origin: c.env.BETTER_AUTH_URL, credentials: true })(c, next));

app.all("/auth/*", (c) => getAuth(c.env).handler(c.req.raw));

app.get("/health", (c) => c.json({ ok: true }));

/**
 * Every chat route starts here. The userId is part of the predicate rather
 * than a check after the read, so there is no window in which someone else's
 * chat is loaded and then rejected.
 */
async function ownedChat(db: Database, chatId: string, userId: string) {
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    .limit(1);
  return chat;
}

const chatRoutes = new Hono<AuthedEnv>();

chatRoutes.use("/*", requireSession);

chatRoutes.get("/", async (c) => {
  const db = getDatabase(c.env.DB);
  const rows = await db
    .select()
    .from(chats)
    .where(eq(chats.userId, c.get("user").id))
    .orderBy(desc(chats.updatedAt))
    .limit(200);

  // Bounded here rather than in the browser, so every reader agrees and a
  // stuck row cannot outlive one request's idea of the truth.
  for (const chat of rows) chat.awaitingReply = typing(chat);
  return c.json({ chats: rows.map(withModel) });
});

chatRoutes.post("/", async (c) => {
  const parsed = newChat.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid body." }, 400);
  }

  const now = new Date();
  const db = getDatabase(c.env.DB);
  const [chat] = await db
    .insert(chats)
    .values({
      id: crypto.randomUUID(),
      userId: c.get("user").id,
      title: parsed.data.title ?? "New chat",
      peerKind: parsed.data.peerKind ?? "bot",
      peerImage: parsed.data.peerImage ?? null,
      provider: parsed.data.provider ?? null,
      model: parsed.data.model ?? null,
      avatarShape: parsed.data.avatarShape ?? null,
      avatarColour: parsed.data.avatarColour ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  // Start the agent in the same request, so the chat the browser opens
  // already has the opening line in it rather than an empty thread that
  // fills in a moment later.
  const config = await keyFor(c.env, c.get("user").id, chat!);
  if (isConfigError(config)) return c.json({ chat, error: config.error }, config.status);

  await agentFor(c.env, chat!.id).start(
    config,
    { userId: c.get("user").id, agentId: chat!.id },
    chat!.title,
    instructionsFor(chat!),
  );

  return c.json({ chat }, 201);
});

chatRoutes.patch("/:chatId", async (c) => {
  const parsed = renameChat.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid body." }, 400);
  }

  const db = getDatabase(c.env.DB);
  const [chat] = await db
    .update(chats)
    .set(parsed.data)
    .where(and(eq(chats.id, c.req.param("chatId")), eq(chats.userId, c.get("user").id)))
    .returning();
  if (!chat) return c.json({ error: "Not found" }, 404);

  return c.json({ chat });
});

/**
 * Delete a chat, and everything that only existed because of it.
 *
 * Three places hold a chat's state: the row in D1, the agent's Durable Object
 * — which is where the transcript, the soul, the memory and the notes live —
 * and the agent's scratch directory in the drive. Removing only the row would
 * leave the other two behind, unreachable and uncountable, and the scratch
 * would keep taking up the person's quota for a chat they deleted.
 *
 * Ownership is checked first, and the two best-effort cleanups run before the
 * row goes: if one of them fails the delete still succeeds, because a chat
 * somebody asked to be rid of should not survive a failure to tidy up after
 * it. What is left behind in that case is logged rather than silent.
 */
chatRoutes.delete("/:chatId", async (c) => {
  const db = getDatabase(c.env.DB);
  const chatId = c.req.param("chatId");
  const userId = c.get("user").id;

  const chat = await ownedChat(db, chatId, userId);
  if (!chat) return c.json({ error: "Not found" }, 404);

  try {
    await agentFor(c.env, chatId).destroy();
  } catch (error) {
    console.error(`Could not clear the agent for chat ${chatId}`, error);
  }

  try {
    await new Drive(c.env.DRIVE, userId).remove(agentScratch(chatId));
  } catch (error) {
    console.error(`Could not clear the scratch directory for chat ${chatId}`, error);
  }

  await db.delete(chats).where(and(eq(chats.id, chatId), eq(chats.userId, userId)));

  return c.body(null, 204);
});

chatRoutes.get("/:chatId/messages", async (c) => {
  const db = getDatabase(c.env.DB);
  let chat = await ownedChat(db, c.req.param("chatId"), c.get("user").id);
  if (!chat) return c.json({ error: "Not found" }, 404);

  // Pi owns the transcript, so the agent is asked for it rather than D1.
  const messages = await agentFor(c.env, chat.id).messages();

  /*
   * Fill in the list's preview for a chat that predates the column.
   *
   * The agent keeps `lastReply` current from here on, but a conversation
   * that already existed has a transcript and a null preview, and would read
   * as "No messages yet" in the list forever. Opening it is the moment the
   * transcript is in hand anyway, so this costs one write, once.
   */
  /*
   * Opening a chat is the one moment both facts are in hand, so it is also
   * where a stale "typing" is put right: if the transcript ends on the
   * agent, the reply plainly arrived and the flag is wrong.
   */
  if (chat.awaitingReply && messages.at(-1)?.role === "assistant") {
    await db.update(chats).set({ awaitingReply: false }).where(eq(chats.id, chat.id));
    chat = { ...chat, awaitingReply: false };
  }

  if (chat.lastReply === null) {
    const reply = messages.findLast((message) => message.role === "assistant");
    if (reply) {
      const lastReply = previewOf(reply.body);
      await db.update(chats).set({ lastReply }).where(eq(chats.id, chat.id));
      return c.json({ chat: { ...chat, lastReply }, messages });
    }
  }

  return c.json({ chat: withModel({ ...chat, awaitingReply: typing(chat) }), messages });
});

chatRoutes.post("/:chatId/messages", async (c) => {
  const parsed = newMessage.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "A `body` of 1–10000 characters is required." }, 400);
  }

  const db = getDatabase(c.env.DB);
  const chat = await ownedChat(db, c.req.param("chatId"), c.get("user").id);
  if (!chat) return c.json({ error: "Not found" }, 404);

  const config = await keyFor(c.env, c.get("user").id, chat);
  if (isConfigError(config)) return c.json({ error: config.error }, config.status);

  // Normalised here rather than in the object: the agent is told to go and
  // read these paths, so the one place that decides what a path may be is
  // the one place that decides it for the file manager too.
  const attachments: string[] = [];
  for (const raw of parsed.data.attachments ?? []) {
    const path = homePath(raw);
    if (path === null || !path)
      return c.json({ error: `${raw} is not a path in your drive.` }, 400);
    attachments.push(path);
  }

  // Accepted, not answered: the agent stores the message, answers in its own
  // time, and pushes the result down the socket.
  await agentFor(c.env, chat.id).send(
    config,
    { userId: c.get("user").id, agentId: chat.id },
    {
      text: parsed.data.body,
      attachments,
      ...(parsed.data.replyTo ? { replyTo: parsed.data.replyTo } : {}),
    },
  );

  // The list is ordered by activity, so sending moves the chat up it.
  await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chat.id));

  return c.body(null, 202);
});

/**
 * Mark a chat read.
 *
 * Called by the thread as it opens and whenever a reply lands while it is
 * open. Explicit rather than inferred from the transcript read: the chat
 * list is rendered in the same request as the thread, so a clear that
 * happened as a side effect of loading messages could easily be read back
 * before it was written.
 */
chatRoutes.post("/:chatId/read", async (c) => {
  const db = getDatabase(c.env.DB);
  const [chat] = await db
    .update(chats)
    .set({ unread: 0 })
    .where(and(eq(chats.id, c.req.param("chatId")), eq(chats.userId, c.get("user").id)))
    .returning();
  if (!chat) return c.json({ error: "Not found" }, 404);

  return c.body(null, 204);
});

/**
 * A ticket for the chat's socket. Authenticated by cookie like everything
 * else; the socket itself cannot be, which is what the ticket is for.
 */
chatRoutes.post("/:chatId/socket", async (c) => {
  const db = getDatabase(c.env.DB);
  const chat = await ownedChat(db, c.req.param("chatId"), c.get("user").id);
  if (!chat) return c.json({ error: "Not found" }, 404);

  const ticket = await mintTicket(c.env.CREDENTIALS_SECRET, chat.id, c.get("user").id);
  const url = new URL(c.req.url);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = `?ticket=${encodeURIComponent(ticket)}`;

  return c.json({ url: url.toString() });
});

/**
 * The agent socket. Mounted before the session-guarded chat routes because a
 * WebSocket handshake carries no cookie — a ticket stands in for one.
 */
app.get("/chats/:chatId/socket", async (c) => {
  const ticket = c.req.query("ticket");
  if (!ticket) return c.json({ error: "A ticket is required." }, 401);

  const claim = await readTicket(c.env.CREDENTIALS_SECRET, ticket);
  if (!claim || claim.chatId !== c.req.param("chatId")) {
    return c.json({ error: "That ticket is not valid." }, 401);
  }

  // The ticket proved ownership when it was minted; check it still holds, so
  // a deleted chat cannot be watched with a ticket from a minute ago.
  const db = getDatabase(c.env.DB);
  const chat = await ownedChat(db, claim.chatId, claim.userId);
  if (!chat) return c.json({ error: "Not found" }, 404);

  return agentFor(c.env, chat.id).fetch(c.req.raw);
});

app.route("/chats", chatRoutes);
app.route("/drive", drive);
app.route("/tasks", taskRoutes);
app.route("/integrations", integrationRoutes);
app.route("/settings", settings);

/**
 * Pi's own instruction field. Deliberately thin: everything that can change —
 * who the agent is, what files it has, what its soul says — is a prompt
 * section instead, so it is re-read on every request rather than frozen into
 * the session when it was created.
 */
function instructionsFor(chat: { title: string }) {
  return `You are ${chat.title}.`;
}

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "Internal error" }, 500);
});

app.notFound((c) => c.json({ error: "Not found" }, 404));

export { ChatAgent, TaskAgent };

export default app;
