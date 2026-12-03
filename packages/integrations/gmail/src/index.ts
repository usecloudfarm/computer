import { z } from "zod";
import { createAction, createApp, oauth } from "@cloudfarm/computer";
import type { OAuthCredentials } from "@cloudfarm/computer";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Gmail as an app plugin.
 *
 * Google publishes a hosted Gmail MCP server, and this deliberately does not
 * use it: that server needs a second service enabled beyond the Gmail API,
 * rejects OAuth clients not flagged as AI agents, answers `tools/list` with
 * HTTP 403 and a valid body, and hides send, reply and forward behind a form
 * elicitation an unattended agent cannot complete. The REST API underneath
 * has none of those properties and is enabled for anyone who finished
 * consent.
 *
 * `oauth()` here can refresh itself. Pass a refresh token and the OAuth
 * client alongside the access token and `app.refresh()` exchanges them at
 * Google's token endpoint; pass the access token alone and it behaves as
 * before, with the host responsible for handing over a live one. Which is
 * right depends on the binding: a per-request app wants the host's token, a
 * long-lived one wants to renew its own.
 *
 * There is no `send`. Drafting is the useful 90% and sending is the part
 * that cannot be taken back, so an agent writes the draft and a person sends
 * it. Add a send action the day somebody asks for it, deliberately.
 */

type Header = { name?: string; value?: string };
type Part = {
  mimeType?: string;
  body?: { data?: string };
  parts?: Part[];
  headers?: Header[];
};

/** Gmail stores bodies base64url-encoded, sometimes nested several deep. */
function decode(data: string): string {
  try {
    const binary = atob(data.replaceAll("-", "+").replaceAll("_", "/"));
    return new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.codePointAt(0) ?? 0));
  } catch {
    return "";
  }
}

function headerOf(part: Part | undefined, name: string): string {
  return (
    (part?.headers ?? []).find((one) => one.name?.toLowerCase() === name.toLowerCase())?.value ?? ""
  );
}

/** The first plain-text body, falling back to HTML with the tags stripped. */
function textOf(part: Part | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = textOf(child);
    if (found) return found;
  }
  if (part.mimeType === "text/html" && part.body?.data) {
    return decode(part.body.data)
      .replaceAll(/<(style|script)[\s\S]*?<\/\1>/gi, "")
      .replaceAll(/<[^>]+>/g, " ")
      .replaceAll(/\s+/g, " ")
      .trim();
  }
  return "";
}

function clamp(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…[truncated]` : text;
}

/** RFC 822, base64url — what the drafts endpoint takes. */
function mime(fields: { to: string; cc?: string; subject: string; body: string }): string {
  const lines = [
    `To: ${fields.to}`,
    ...(fields.cc ? [`Cc: ${fields.cc}`] : []),
    `Subject: ${fields.subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    fields.body,
  ];
  let binary = "";
  for (const byte of new TextEncoder().encode(lines.join("\r\n"))) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * Google's token endpoint. Not in `allowedHosts`, and it does not need to
 * be: that list constrains the hosts an *action* may reach, because an
 * action's URL can be shaped by its arguments and therefore by a prompt.
 * This URL is a constant in this file, reachable only through `refresh()`,
 * which takes no arguments at all.
 */
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * Exchange a refresh token for a fresh access token.
 *
 * Google returns `refresh_token` only on the first consent — never on a
 * refresh — so the response deliberately omits it and the scheme carries
 * the existing one over. Returning `refreshToken: undefined` here would
 * strip it and make the next refresh impossible.
 */
async function renew({
  refreshToken,
  clientId,
  clientSecret,
}: OAuthCredentials): Promise<{ accessToken: string; expiresAt?: number }> {
  if (!refreshToken || !clientId || !clientSecret) {
    throw new Error(
      "Gmail cannot refresh without a refresh token and the OAuth client. Construct it as gmail({ accessToken, refreshToken, clientId, clientSecret }).",
    );
  }

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  const payload = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  } | null;

  if (!response.ok || !payload?.access_token) {
    /*
     * `invalid_grant` is the one worth naming. It means the refresh token
     * is dead — revoked, or expired after the app sat unused — and no
     * number of retries will fix it; the person has to consent again.
     */
    const reason = payload?.error_description ?? payload?.error ?? `HTTP ${response.status}`;
    throw new Error(
      payload?.error === "invalid_grant"
        ? `Google rejected the refresh token (${reason}). It has been revoked or has expired; reconnect the account.`
        : `Google refused to refresh the Gmail token: ${reason}`,
    );
  }

  return {
    accessToken: payload.access_token,
    ...(typeof payload.expires_in === "number"
      ? // A minute of slack, so a token does not expire mid-request.
        { expiresAt: Date.now() + (payload.expires_in - 60) * 1000 }
      : {}),
  };
}

export const gmail = createApp({
  id: "gmail",
  name: "Gmail",
  description: "Search, read and label Gmail, and leave drafts for the person to send.",
  icon: "https://cdn.simpleicons.org/gmail",
  auth: oauth({
    describe: "A Google OAuth access token with the gmail.* scopes.",
    refresh: renew,
  }),
  options: z.object({
    baseUrl: z.string().url().optional().describe("Override the API base, for a test double."),
  }),
  allowedHosts: () => ["gmail.googleapis.com"],
  http: ({ baseUrl }) => ({ baseUrl: baseUrl ?? API }),

  actions: {
    searchThreads: createAction({
      summary: "Search the mailbox and get back matching threads, newest first.",
      useCases: [
        "find an email",
        "search my inbox",
        "what did someone send me",
        "find recruiter emails",
        "check for a message about",
      ],
      keywords: ["gmail", "mail", "inbox", "message", "thread", "search"],
      sideEffects: "read",
      input: z.object({
        query: z
          .string()
          .min(1)
          .describe("Gmail search syntax: `from:x@y.com`, `newer_than:7d`, `has:attachment`."),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      output: z.object({
        query: z.string(),
        threads: z.array(
          z.object({
            threadId: z.string(),
            subject: z.string(),
            from: z.string(),
            date: z.string(),
            snippet: z.string(),
          }),
        ),
      }),
      example: '{ query: "from:recruiter newer_than:30d", limit: 10 }',
      handler: async ({ query, limit }, context) => {
        const found = await context.http.get<{ threads?: { id: string }[] }>(
          `threads?q=${encodeURIComponent(query)}&maxResults=${limit}`,
        );

        const threads = [];
        // The list endpoint returns ids only, so each thread costs a fetch
        // for its newest message's headers. That is why `limit` is capped.
        for (const { id } of found.threads ?? []) {
          const thread = await context.http.get<{
            messages?: { payload?: Part; snippet?: string }[];
          }>(`threads/${id}?format=metadata`);
          const last = thread.messages?.at(-1);
          threads.push({
            threadId: id,
            subject: headerOf(last?.payload, "Subject") || "(no subject)",
            from: headerOf(last?.payload, "From"),
            date: headerOf(last?.payload, "Date"),
            snippet: last?.snippet ?? "",
          });
        }
        return { query, threads };
      },
    }),

    getThread: createAction({
      summary: "Read one thread in full: every message, with headers and body.",
      useCases: ["read the email", "open that thread", "what does the message say"],
      keywords: ["gmail", "read", "thread", "message", "body"],
      sideEffects: "read",
      input: z.object({
        threadId: z.string().min(1).describe("From searchThreads."),
        maxCharsPerMessage: z.number().int().min(200).max(20_000).default(4000),
      }),
      output: z.object({
        threadId: z.string(),
        messages: z.array(
          z.object({
            from: z.string(),
            to: z.string(),
            date: z.string(),
            subject: z.string(),
            body: z.string(),
          }),
        ),
      }),
      example: '{ threadId: "18f0a1b2c3d4e5f6" }',
      handler: async ({ threadId, maxCharsPerMessage }, context) => {
        const thread = await context.http.get<{
          messages?: { payload?: Part; snippet?: string }[];
        }>(`threads/${threadId}?format=full`);

        return {
          threadId,
          messages: (thread.messages ?? []).map((message) => ({
            from: headerOf(message.payload, "From"),
            to: headerOf(message.payload, "To"),
            date: headerOf(message.payload, "Date"),
            subject: headerOf(message.payload, "Subject"),
            body: clamp(
              textOf(message.payload) || message.snippet || "(no readable body)",
              maxCharsPerMessage,
            ),
          })),
        };
      },
    }),

    listLabels: createAction({
      summary: "List the mailbox's labels and their ids.",
      useCases: ["what labels do I have", "find the label id"],
      keywords: ["gmail", "label", "folder"],
      sideEffects: "read",
      input: z.object({}),
      output: z.object({
        labels: z.array(z.object({ id: z.string(), name: z.string(), type: z.string() })),
      }),
      example: "{}",
      handler: async (_input, context) => {
        const found = await context.http.get<{
          labels?: { id?: string; name?: string; type?: string }[];
        }>("labels");
        return {
          labels: (found.labels ?? []).map((label) => ({
            id: label.id ?? "",
            name: label.name ?? "",
            type: label.type ?? "user",
          })),
        };
      },
    }),

    createDraft: createAction({
      summary: "Write a draft and leave it in Drafts. It is never sent.",
      useCases: ["draft a reply", "write an email", "prepare a response"],
      keywords: ["gmail", "draft", "compose", "reply", "write"],
      // A draft changes the mailbox, so this is not a read — but it is also
      // not a send, and nothing leaves the account.
      sideEffects: "write",
      input: z.object({
        to: z.string().min(1).describe("Recipient address, or several comma separated."),
        subject: z.string().min(1),
        body: z.string().describe("Plain text. No Markdown — this becomes an email."),
        cc: z.string().optional(),
        threadId: z.string().optional().describe("Reply within this thread."),
      }),
      output: z.object({ draftId: z.string(), note: z.string() }),
      example: '{ to: "sam@example.com", subject: "Re: role", body: "Thanks — …" }',
      handler: async ({ to, subject, body, cc, threadId }, context) => {
        const draft = await context.http.post<{ id?: string }>("drafts", {
          message: {
            raw: mime({ to, subject, body, ...(cc ? { cc } : {}) }),
            ...(threadId ? { threadId } : {}),
          },
        });
        return {
          draftId: draft.id ?? "",
          note: "Saved to Drafts. Nothing has been sent — the person sends it.",
        };
      },
    }),

    getProfile: createAction({
      summary: "Which mailbox this is, and how much is in it.",
      useCases: ["which account is connected", "whose inbox is this"],
      keywords: ["gmail", "account", "profile", "address"],
      sideEffects: "read",
      input: z.object({}),
      output: z.object({
        emailAddress: z.string(),
        messagesTotal: z.number(),
        threadsTotal: z.number(),
      }),
      example: "{}",
      handler: async (_input, context) => {
        const profile = await context.http.get<{
          emailAddress?: string;
          messagesTotal?: number;
          threadsTotal?: number;
        }>("profile");
        return {
          emailAddress: profile.emailAddress ?? "",
          messagesTotal: profile.messagesTotal ?? 0,
          threadsTotal: profile.threadsTotal ?? 0,
        };
      },
    }),
  },
});
