import { googleApi, schema, str, truncate, type NativeTool } from "./native.js";
import type { ConnectedServer } from "./store.js";

/**
 * Gmail, spoken directly to the REST API.
 *
 * Google publishes a hosted Gmail MCP server, and we used it until it proved
 * more trouble than the API it wraps: it answers `tools/list` with HTTP 403
 * and a valid body, it needs a second service (`gmailmcp.googleapis.com`)
 * enabled beyond the Gmail API itself, it rejects OAuth clients that are not
 * flagged as AI agents, and it withholds send, reply and forward behind a
 * form-elicitation round trip that a non-interactive agent cannot complete.
 *
 * The REST API has none of those properties. It is stable, it is already
 * enabled for anyone who finished the OAuth flow, and it needs no extra
 * consent — the scopes we hold cover everything here. Writing the five tools
 * we actually want is less work than working around a wrapper around them.
 *
 * Deliberately five, not thirty. The agent reaches these through a search, so
 * the useful set is the one that answers "what did somebody send me and what
 * do I want to say back" — not a faithful mirror of every Gmail endpoint.
 */

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export const GMAIL_TOOLS: NativeTool[] = [
  {
    name: "gmail_search_threads",
    description:
      "Search the mailbox and return matching threads, newest first, with sender, subject, date and a snippet. `query` is Gmail search syntax, the same as the search box: `from:someone@x.com`, `newer_than:7d`, `has:attachment`, `label:inbox`, and quoted phrases all work. Start here; it is the cheapest way to find anything.",
    input: schema(
      {
        query: str("Gmail search syntax, e.g. `from:recruiter newer_than:30d`."),
        limit: { type: "number", description: "How many threads, 1–25. Default 10." },
      },
      ["query"],
    ),
  },
  {
    name: "gmail_get_thread",
    description:
      "Read one whole thread: every message in it, with headers and plain-text body. Take `threadId` from gmail_search_threads. Long bodies are truncated, so quote what matters rather than assuming the whole message is here.",
    input: schema({ threadId: str("The thread id from a search result.") }, ["threadId"]),
  },
  {
    name: "gmail_list_labels",
    description: "List the mailbox's labels, with their ids. Useful before filtering by label.",
    input: schema({}),
  },
  {
    name: "gmail_create_draft",
    description:
      "Write a draft and leave it in Drafts for the person to review and send. It is never sent by this tool. To answer an existing thread, pass its `threadId` so the draft lands in that conversation.",
    input: schema(
      {
        to: str("Recipient address, or several separated by commas."),
        subject: str("Subject line."),
        body: str("Plain text body. No Markdown — this becomes an email."),
        cc: str("Optional cc addresses, comma separated."),
        threadId: str("Optional: the thread to reply within."),
      },
      ["to", "subject", "body"],
    ),
  },
  {
    name: "gmail_get_profile",
    description:
      "Whose mailbox this is, and how much is in it. Use it to confirm which account is connected.",
    input: schema({}),
  },
];

const api = (server: ConnectedServer, path: string, init?: { method?: string; body?: unknown }) =>
  googleApi(server, `${API}${path}`, init);

/** Gmail stores bodies base64url-encoded, sometimes across nested parts. */
function decode(data: string): string {
  const padded = data.replaceAll("-", "+").replaceAll("_", "/");
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.codePointAt(0) ?? 0);
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

type Part = {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: Part[];
  headers?: { name?: string; value?: string }[];
};

/** The first plain-text body in a message, however deeply it is nested. */
function textOf(part: Part | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = textOf(child);
    if (found) return found;
  }
  // No plain alternative: fall back to HTML with the tags taken out, which
  // is worse than a real parse and much better than nothing.
  if (part.mimeType === "text/html" && part.body?.data) {
    return decode(part.body.data)
      .replaceAll(/<style[\s\S]*?<\/style>/gi, "")
      .replaceAll(/<script[\s\S]*?<\/script>/gi, "")
      .replaceAll(/<[^>]+>/g, " ")
      .replaceAll(/\s+/g, " ")
      .trim();
  }
  return "";
}

function header(part: Part | undefined, name: string): string {
  const found = (part?.headers ?? []).find((one) => one.name?.toLowerCase() === name.toLowerCase());
  return found?.value ?? "";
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
  const bytes = new TextEncoder().encode(lines.join("\r\n"));
  let binary = "";
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function callGmail(
  server: ConnectedServer,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  switch (name) {
    case "gmail_search_threads": {
      const query = String(args.query ?? "").trim();
      if (!query) throw new Error("A `query` is required.");
      const limit = Math.min(Math.max(Number(args.limit ?? 10) || 10, 1), 25);

      const found = (await api(
        server,
        `/threads?q=${encodeURIComponent(query)}&maxResults=${limit}`,
      )) as { threads?: { id: string }[] };

      const threads = found.threads ?? [];
      if (threads.length === 0) return `No threads match ${query}.`;

      // The list endpoint returns ids only, so each thread is fetched for
      // its newest message's headers. Bounded by `limit` for that reason.
      const rows: string[] = [];
      for (const { id } of threads) {
        const thread = (await api(server, `/threads/${id}?format=metadata`)) as {
          messages?: { payload?: Part; snippet?: string }[];
        };
        const last = thread.messages?.at(-1);
        rows.push(
          [
            `${header(last?.payload, "Subject") || "(no subject)"}`,
            `  from ${header(last?.payload, "From")}  ·  ${header(last?.payload, "Date")}`,
            `  threadId: ${id}`,
            last?.snippet ? `  ${last.snippet}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
      return rows.join("\n\n");
    }

    case "gmail_get_thread": {
      const threadId = String(args.threadId ?? "").trim();
      if (!threadId) throw new Error("A `threadId` is required.");

      const thread = (await api(server, `/threads/${threadId}?format=full`)) as {
        messages?: { payload?: Part; snippet?: string }[];
      };
      const messages = thread.messages ?? [];
      if (messages.length === 0) return "That thread has no messages.";

      return messages
        .map((message, index) =>
          [
            `--- message ${index + 1} of ${messages.length} ---`,
            `From: ${header(message.payload, "From")}`,
            `To: ${header(message.payload, "To")}`,
            `Date: ${header(message.payload, "Date")}`,
            `Subject: ${header(message.payload, "Subject")}`,
            "",
            truncate(textOf(message.payload) || message.snippet || "(no readable body)"),
          ].join("\n"),
        )
        .join("\n\n");
    }

    case "gmail_list_labels": {
      const found = (await api(server, "/labels")) as {
        labels?: { id: string; name: string; type?: string }[];
      };
      return (found.labels ?? [])
        .map((label) => `${label.name}  (${label.id}${label.type ? `, ${label.type}` : ""})`)
        .join("\n");
    }

    case "gmail_create_draft": {
      const to = String(args.to ?? "").trim();
      const subject = String(args.subject ?? "").trim();
      const body = String(args.body ?? "");
      if (!to || !subject) throw new Error("`to` and `subject` are required.");

      const raw = mime({
        to,
        subject,
        body,
        ...(args.cc ? { cc: String(args.cc) } : {}),
      });
      const draft = (await api(server, "/drafts", {
        method: "POST",
        body: {
          message: {
            raw,
            ...(args.threadId ? { threadId: String(args.threadId) } : {}),
          },
        },
      })) as { id?: string };

      return `Draft saved (id ${draft.id ?? "unknown"}). It is in Drafts for the person to review and send; nothing has been sent.`;
    }

    case "gmail_get_profile": {
      const profile = (await api(server, "/profile")) as {
        emailAddress?: string;
        messagesTotal?: number;
        threadsTotal?: number;
      };
      return `${profile.emailAddress ?? "unknown"} — ${profile.messagesTotal ?? "?"} messages in ${profile.threadsTotal ?? "?"} threads.`;
    }

    default:
      throw new Error(`${name} is not a Gmail tool.`);
  }
}
