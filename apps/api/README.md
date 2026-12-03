# @cloudfarm/api

The HTTP API: Hono on Cloudflare Workers, Better Auth for sessions, Drizzle
ORM over D1.

```sh
cp .dev.vars.example .dev.vars        # then fill in BETTER_AUTH_SECRET
pnpm --filter @cloudfarm/api db:migrate
pnpm --filter @cloudfarm/api dev      # http://localhost:8787
```

`wrangler dev` runs a local D1 in `.wrangler/`, so nothing needs a Cloudflare
account until you deploy.

## Routes

Everything is under `/api`, which is the path the browser uses too — the Next
rewrite passes it through unchanged, so Better Auth's `basePath` means the
same thing on both sides.

| method   | path                          | what it does                                |
| -------- | ----------------------------- | ------------------------------------------- |
| `ALL`    | `/api/auth/*`                 | Better Auth: sign-up, sign-in, session, out |
| `GET`    | `/api/health`                 | `{ ok: true }`                              |
| `GET`    | `/api/chats`                  | your chats, most recent activity first      |
| `POST`   | `/api/chats`                  | `{ title?, peerKind?, peerImage? }` → 201   |
| `PATCH`  | `/api/chats/:id`              | any of those three → the updated chat       |
| `DELETE` | `/api/chats/:id`              | 204; its messages cascade                   |
| `GET`    | `/api/chats/:id/messages`     | `{ chat, messages }`, oldest first          |
| `POST`   | `/api/chats/:id/messages`     | `{ body }` → the created message, 201       |
| `GET`    | `/api/settings/providers`     | your providers, each with a masked hint     |
| `PUT`    | `/api/settings/providers/:id` | `{ key }` → sealed and stored               |
| `DELETE` | `/api/settings/providers/:id` | 204                                         |
| `GET`    | `/api/settings/connections`   | `{ connections: [] }` for now               |

Every `/api/chats` route sits behind `requireSession` and answers 401 without
one. A chat belonging to someone else is a 404, not a 403 — nothing here
confirms that an id exists.

`POST .../messages` hands the message to the chat's agent and waits for the
model, then bumps the chat's `updatedAt` so answering moves it up the list. A
chat with no provider answers 400; one whose provider has no key answers 409
naming the provider, rather than failing three layers down.

## The agent

Each chat gets a **Durable Object** (`src/agent.ts`), named by the chat id,
and that object runs the **Pi** harness. Pi owns the conversation: transcript,
tool calls, retries, crash recovery and compaction all live in its own `pi_*`
tables in that object's SQLite. D1 keeps only the chat index — who owns it,
what it is called, which provider answers — because Pi knows nothing about
users and the chat list has to be readable without waking every object.

There is no `messages` table any more. Two stores of one conversation is the
drift this avoids; `GET /api/chats/:id/messages` asks the object.

**Compaction is Pi's**, configured rather than written: above
`contextWindow - reserveTokens` the next request waits for one,
`keepRecentTokens` decides how much stays verbatim, and each compaction
appends a `pi.compaction` entry that heads the first entry it keeps. The
active transcript is therefore the newest summary plus everything after it,
and it cascades, because the next compaction summarises the previous summary
along with what followed.

**The opening line is written, not generated.** `What do you want to do?` is
the same sentence every time; spending a model call on it would make opening a
chat slow and cost money to say something already known. It is appended with
Pi's `init`, so Pi treats it as a real assistant turn.

### What the agent is told, and what it keeps

The system prompt is assembled from **prompt sections**, not frozen into the
session when it was created, because two of the three change while the agent
is running:

| section       | holds                                                                  |
| ------------- | ---------------------------------------------------------------------- |
| `environment` | who it is, that the conversation is its own, and what each file is for |
| `soul`        | the contents of `SOUL.md`, re-read every request                       |
| `first-task`  | the nudge to write a soul — and **only** while there isn't one         |

That last one is why the nudge is a section rather than a message: it
disappears the moment `SOUL.md` stops saying "has not been written yet", so
it cannot keep asking for something already done. No counting of turns, no
flag to keep in step.

Pi's own `instructions` field is left thin — just the name — for the same
reason.

### The agent's filesystem

Three files, in `src/agent-fs.ts`, living in the **Durable Object's own
SQLite** beside Pi's transcript. Not D1: these belong to exactly one
conversation and should travel with it, and a per-agent filesystem in a
shared database would need a tenant column on every query. Tables are
prefixed `agent_` so they cannot collide with Pi's `pi_`.

| file                  | who writes it                                                              |
| --------------------- | -------------------------------------------------------------------------- |
| `SOUL.md`             | the agent, with `update_soul`. Always in the prompt, so it never reads it. |
| `MEMORY.md`           | the agent, with `update_memory`. Read on demand, not injected.             |
| `notes/YYYY-MM-DD.md` | **only** `add_note`, which picks the file from the clock.                  |

A log the agent can edit is not a log — it is a draft with dates in it — so
there is no tool that writes a note by path, and `read_file` is the only way
it reaches them.

`add_note` is the one tool marked `replay: "unsafe"`: appending twice would
say it twice, so a run cut off mid-call must not rerun it. The others are
idempotent and safe to replay.

Files are **seeded, never overwritten** on start, so a restart cannot wipe a
soul the agent has since made its own.

### The socket

A chat that is open holds a WebSocket to its own agent. The agent pushes the
whole transcript on connect and again whenever it changes, so a second tab —
or a second device — sees an answer without asking for it.

`POST .../messages` therefore **accepts rather than answers**: `submit()`
returns once Pi has durably stored the input, the request ends `202`, and the
model runs behind it. The answer arrives on the socket.

The socket goes **straight to the Worker**, not through the web app's `/api`
rewrite, which proxies HTTP but not an upgrade. A first-party session cookie
would not travel to that origin and a socket cannot carry a header, so
`POST .../socket` — authenticated by cookie like everything else — mints a
**ticket**: chat id, user id and an expiry, signed with HMAC and good for one
minute. The upgrade route checks the signature, re-checks ownership in D1 (so
a chat deleted since the ticket was minted cannot be watched), and hands the
request to the object.

Sockets are hibernatable, so a connected client does not pin the object in
memory.

### The key never rests in the object

The Worker unseals the person's provider key from D1 and passes it to the
object for the length of one call. Nothing writes it down there, so the sealed
copy in D1 stays the only one at rest — an unsealed second copy in the
object's storage would undo the point of sealing it.

The cost is honest: a run that an alarm resumes after an eviction has no key
until the next request brings one.

## Auth

Email and password, with the session in an HTTP-only cookie. `src/auth.ts`
holds the configuration; `src/session.ts` is the middleware that
refuses a request without a session, which is what lets every chat handler
read `c.get("user")` without a null check.

- **`BETTER_AUTH_URL` is the Next origin, not this Worker.** The browser only
  ever reaches `/api/auth/*` through Next's rewrite, so that is the origin
  Better Auth must sign callbacks for and check requests against.
- **`BETTER_AUTH_SECRET` is a secret**, not a `var`: `.dev.vars` locally,
  `wrangler secret put BETTER_AUTH_SECRET
wrangler secret put CREDENTIALS_SECRET` in production.
- **The client address comes from `cf-connecting-ip`.** Workers do not set
  `X-Forwarded-For`, which Better Auth reads by default, and without it every
  request shares one rate-limit bucket per path.
- **One auth instance per isolate.** Building it parses the config and derives
  key material; the bindings it closes over are the same for every request an
  isolate serves.

## The database

```sh
pnpm --filter @cloudfarm/api auth:generate     # auth config → src/db/auth-schema.ts
pnpm --filter @cloudfarm/api db:generate       # schema change → SQL in drizzle/
pnpm --filter @cloudfarm/api db:migrate        # apply to the local D1
pnpm --filter @cloudfarm/api db:migrate:remote # apply to the real one
```

`src/db/schema.ts` is the single source of truth, and it re-exports
`src/db/auth-schema.ts` — the `user`, `session`, `account` and `verification`
tables, generated by Better Auth's CLI from the same options the Worker runs,
so the schema cannot drift from the library that reads it. Don't hand-edit
that file; run `auth:generate`.

`auth.config.ts` exists only for that command: the CLI reads the schema off a
materialised instance, and the real one is a factory over request bindings.

`drizzle-kit generate` then diffs the whole schema and writes a numbered
migration; `wrangler d1 migrations apply` runs them, because it already owns
the binding and the local/remote distinction — so drizzle-kit never needs D1
credentials.

`chats` carry a `userId` and cascade on user delete; `messages` cascade on
chat delete. A chat is with somebody: `title` is their name, `peerKind` is
`"person" | "bot"`, and `peerImage` is a URL or null — null far more often
than not, which is why the avatar has to work from the name alone. `messages.role` is `"user" | "assistant"` — plain text rather
than an enum, so adding a third value does not need a table rebuild on
SQLite. A Drizzle client is built once per isolate for the same reason the
auth instance is.

## Provider keys

People add their own model-provider keys in Settings. The key is sealed with
AES-GCM before it is stored — `src/secrets.ts` — under a key derived from the
`CREDENTIALS_SECRET` binding, with a fresh IV per seal. A leaked copy of the
database is not a leaked set of API keys; it is a table of noise without the
secret, which lives in Cloudflare's secret store rather than beside the data.

**The key never travels back to the browser.** The only thing the API returns
is `hint`, its last four characters — enough to tell two keys apart, useless
to anyone else. There is no read endpoint; a key can be replaced or removed,
not fetched.

One row per provider per person, enforced by a unique index, so setting a key
upserts rather than leaving two rows and a question about which is live.

This is not a KMS. One secret seals every row, and rotating it means
re-sealing everything. It is the right size for an app that holds its users'
keys and has no key-management service yet.

## Deploying

```sh
wrangler d1 create cloudfarm        # put the id it prints in wrangler.jsonc
wrangler secret put BETTER_AUTH_SECRET
pnpm --filter @cloudfarm/api db:migrate:remote
pnpm --filter @cloudfarm/api deploy
```

Set `BETTER_AUTH_URL` in `wrangler.jsonc` to the deployed web origin first; it
defaults to `http://localhost:3000`.

`wrangler.jsonc` ships a placeholder `database_id`. `wrangler dev` ignores it,
so the local loop works unedited and a deploy fails loudly rather than writing
to someone else's database.

## Notes

- **`build` is `wrangler deploy --dry-run`.** It bundles and resolves every
  binding without touching the network, which is the only build this app has
  and a real check that it would deploy.
- **Ownership is in the predicate, not a check after the read.** Every chat
  query matches on `id` _and_ `userId`, so there is no window in which the
  wrong row is loaded and then rejected.
- **The list is ordered by `updatedAt`, which a new message bumps.** Ordering
  by creation would pin a busy chat wherever it started.
- **Bodies are parsed with zod**, so a malformed request is a 400 with a
  message rather than a 500 from the driver.
