# @cloudfarm/web

The chat front end: Next.js (App Router), TypeScript, Tailwind v4, Better
Auth on the client.

```sh
pnpm --filter @cloudfarm/web dev
# http://localhost:3000
```

It reads the API in `apps/api`, so start that too:

```sh
pnpm --filter @cloudfarm/api dev     # http://localhost:8787
```

## The layout

Three columns, filling one screen. The two panes are cards; the rail is not.

```
┌────┬───────────────┬────────────────────────┐
│    │ ╭───────────╮ │╭──────────────────────╮│
│ 🗨  │ │ Chats   + │ ││ 🤖 Analytics Agent   ││
│ 🗒  │ │ 🤖 Support│ ││                      ││
│ 🗀  │ │ 🙂 Lena   │ ││   messages, scrolling││
│ ⊞  │ │ 🤖 Deploy │ ││                      ││
│    │ │ PR Priya  │ ││ ┌──────────────────┐ ││
│ RH │ ╰───────────╯ │╰──────────────────────╯│
└────┴───────────────┴────────────────────────┘
  rail      336px          fills the rest
```

One gutter, used everywhere: the 6px between the two cards is the same 6px
above, below and to the right of them. The rail carries that gutter _inside_
its own width (62px = 56 for the icons + 6), which is what lets its icons
centre against the window edge and the card rather than against the rail's
own box — and why the shell has no left padding. Change one and change the
other.

Every pane is the `panel` utility from `globals.css` — one definition of the
radius, border and surface, rather than the same four classes copied into
five components. `min-height: 0` and `overflow: hidden` are part of it, which
is what makes each card scroll inside its own rounded corners.

**The rail is deliberately not a card.** It sits flush on the page background
so the two cards are the things that read as raised; a third card around a
column of icons is just another border to look past.

`h-screen` on the shell and `min-h-0` on each pane: every column scrolls on
its own, and the page itself never does.

**The middle panel belongs to the section, not to the shell.** The rail is in
`(app)/layout.tsx`; the chat list is in `(app)/(chat)/layout.tsx`, so it is
beside the chat routes only. Tasks, Files and Apps get the rail and the full
width, and each can bring its own list panel when it has one.

## The thread

Two shapes, the way a client that renders model output usually does it: what
you said is a bubble, because it is a short aside you want to pick out of the
thread; what came back is plain text, because it is the content, and a
container around it only narrows the column and fights the Markdown inside.

Assistant messages render through **`@pierre/words`**, so tables, lists,
emphasis and highlighted code all work. It is passed `allowedHtml={{}}`,
which keeps **no** raw HTML — the renderer keeps it by default, and a message
body is text somebody typed, so that setting is the difference between
Markdown and a script tag.

The composer is one rounded box with the send control inside it, and it grows
with the text up to a maximum and then scrolls. Enter sends, Shift+Enter
breaks the line.

**The bar and the composer float over the thread** rather than sitting above
and below it, so messages pass underneath both. Each is backed by
`ProgressiveBlur`: a single `backdrop-filter` has a hard edge — sharp text,
then abruptly frosted, and that edge reads as a border you did not draw — so
it stacks four layers, each blurring more than the last and masked to a band
nearer its edge, and the blur builds instead of switching on.

Both are `pointer-events-none`, with `auto` restored on just their controls.
The empty space between the buttons stays transparent to the wheel, so
scrolling over the bar still scrolls the thread rather than stopping dead.

Every assistant message carries a **copy** and a **reply** button under it.
Copy swaps to a tick for a moment and says nothing when the clipboard refuses
— a denied permission or an insecure origin is not worth a toast about a
button that was never going to work there.

Reply has no threading behind it: there is no parent id on a message, so it
drops a one-line quote into the composer and focuses it, which is the part of
a reply that is real today. One line and capped at 140 characters, because
the point is to say which message you mean, and a whole answer pasted back
would bury what you are writing.

### The rail

Sections sit at the top; **Settings and the avatar sit at the bottom**,
because they are about this person and this installation rather than a place
the work happens. There is no sign-out button there — it lives at the end of
the account modal, where it is one deliberate step away rather than one
mis-click from the thing above it.

Hover and selection share one element, so the radius animates between them: a
rounded square under the pointer that rounds off into a circle when the
section becomes current. Two elements could not do that — there would be
nothing to transition from. The current icon is also filled, which Lucide has
no set for, so it is the same path with `fill="currentColor"`.

The account modal is a native `<dialog>` opened with `showModal()`: Escape,
focus kept inside, the rest of the page inert and a real `::backdrop`, none
of which a div pretending to be a modal gets for free. It shows what a
session actually knows — name, email, whether that email is verified, when
the account was made, the user id — and nothing invented.

### Settings

Settings has its own middle panel of categories, the same card the chat list
uses — the section owns that column, which is why the chat list is scoped to
the chat routes and not to the shell.

A provider key is write-only from the browser's side: it is typed into a
password field with autocomplete off, and what comes back is the last four
characters. The card shows one control for one state — a blue **Add key** when
there is none, a pencil when there is. Replace and remove both live inside the
editor, where there is room to label them.

The email field is read-only on purpose: changing it means proving the new
one, and there is no verification flow yet, so an editable field would promise
something the server cannot do.

### A live thread

An open chat keeps a socket to its agent, so the transcript is pushed rather
than polled. Sending does three things at once: the message appears straight
away as a faded bubble, the composer clears, and a typing bubble sits under it
until the agent answers. The optimistic copy disappears when the same text
comes back as a real entry.

A chat opens on its newest message, and a new message — yours or the
agent's — pulls the thread back to the bottom. One scroll per render is not
enough for that: the Markdown renderer fills an assistant message _after_
React has committed it, so a scroll that fires first lands short and the
answer grows away below the fold. A `ResizeObserver` on the thread catches
every late change — markdown, a code block, the composer gaining a line — and
re-pins.

It only re-pins while you are actually following the tail. Scroll up to read
something and late growth leaves you where you are; a new message still
brings you back.

Waiting is read off the transcript rather than tracked separately — if the
last message is one of yours, the agent has it and has not replied. That stays
true across a reload and in a second tab, which a local flag would not.

### The thread's colours

Both sides are bubbles, told apart by colour rather than shape: **yours in
the agent's own colour**, the agent's on the neutral grey. One palette value
drives the avatar and your side of the conversation, so a thread looks like
the face at the top of it and two chats never look the same.

### Replying

Copy and Reply stay hidden until a message is hovered or focused. Replying
does not paste a quote into the box: it puts the message you are answering in
a row **inside** the composer, where it reads as part of what you are
writing, and the same excerpt reappears above the sent bubble afterwards.

That excerpt survives because it is stored, not reconstructed. A reply is two
different things to two readers — the model needs the quote inline to know
which message is meant, the UI wants it as its own row — so the server sends
the composed version to the model and keeps both parts in the entry's
metadata (Pi's `entry.kind` / `entry.data`). Neither side has to unpick a
quote back out of a string.

Both the reveal and the composer's focus border are driven by React state
rather than `group-hover:` / `focus-within:` classes. Those variants were not
reaching the page in this project's dev build, and state is both reliable and
something a test can assert on.

### The travelling highlight

Hover and selection in the chat list are **two elements that move**, not a
background on each row. Rows cannot animate between each other — they are
separate elements — so the thing that travels has to be a single element
behind them, which means it has to know where each row is. That comes from
measuring the rows with a `ResizeObserver`, not from a row-height constant: a
wrapped name or a different avatar size would quietly desynchronise
arithmetic and this cannot.

Both highlights stay mounted and only move. One that unmounted and remounted
elsewhere would have no previous position to animate from, so it would blink
rather than travel. Selection is the slower of the two — a click is a longer
move than a hover and reads better taking its time.

The chat list header has **no rule under it**: the card's own edge already
separates the list from everything else, and a second line inside it divides
one surface twice. The search box below the title filters the loaded list by
name — a substring match, not a round trip, because the list is already here.

## Avatars

A chat is with somebody, so each row leads with an avatar — and the two kinds
fall back differently, because most chats have no picture and the fallback is
the real case rather than the edge one.

**A person** gets initials on a tinted disc. **A bot** gets a shape of its
own with nothing behind it — no disc, no ring, no shadow, which would draw a
rectangle around a transparent SVG anyway. Eight silhouettes (circle-and-moon,
pill, triangle, arch, bloom, diamond, squircle, hexagon), each flatly
geometric: at 36px the outline is what tells two bots apart, with colour as
the second signal. Nothing oval-and-tapered, because an egg with two dots
under it reads as a human head rather than a device.

Shape and colour are **hashed from the name** — not random, because the
component renders on the server and again in the browser and the two have to
agree. Two hashes, not one used twice: with eight shapes and eight colours,
deriving the second index from the first maps each shape onto exactly one
colour, so there would be 8 faces rather than 64. Twelve colours now, for 96.
Two bots can still land on the same face, at roughly one chance in 96 per
pair; making it impossible means storing the face per chat rather than
deriving it.

Bot faces are alive. Idle, they blink slowly and glance about; hovering a row
perks that bot up — it bobs once, looks around faster, and blinks more often.
Each bot's rhythm is offset by a **negative animation delay** derived from its
name, because a column of faces blinking on the same frame reads as a
rendering fault rather than a room full of robots. All of it sits behind
`prefers-reduced-motion`, so asking for stillness gets a static face rather
than a twitching one.

Nothing in a bot face is computed with trigonometry at render time. `Math.sin`
is not required to agree to the last bit between Node and the browser, and a
petal centre that differs at the fifteenth decimal is a hydration mismatch.

| route                   | what it is                      |
| ----------------------- | ------------------------------- |
| `/`                     | chat section, nothing selected  |
| `/c/[chatId]`           | one thread                      |
| `/tasks`                | routed, empty                   |
| `/settings`             | redirects to the first category |
| `/settings/models`      | providers and API keys          |
| `/settings/connections` | apps and MCP servers            |
| `/settings/account`     | name and email                  |
| `/files`                | routed, empty                   |
| `/apps`                 | routed, empty                   |
| `/sign-in`              | outside the shell               |
| `/sign-up`              | outside the shell               |

## How it talks to the API

```
browser ──▶ Next (3000) ──/api/* rewrite──▶ Hono Worker (8787) ──▶ D1
```

`next.config.ts` rewrites `/api/*` to the Worker **without changing the
path** — the Worker answers on `/api/*` too. So the browser only ever talks
to one origin: no CORS to configure, no API URL in the client bundle, and the
session cookie is first-party rather than third-party, which is what keeps it
working in Safari and through Chrome's third-party cookie phase-out.
`CLOUDFARM_API` points the rewrite somewhere else.

Server components skip the rewrite: a relative URL has no origin to resolve
against on the server, so `src/lib/api.ts` calls `CLOUDFARM_API` directly —
and forwards the incoming `cookie` header, or every server-side read would be
anonymous.

| file                                 | what it does                         |
| ------------------------------------ | ------------------------------------ |
| `src/app/(app)/layout.tsx`           | auth gate and the rail               |
| `src/app/(app)/(chat)/layout.tsx`    | the chat list beside the chat routes |
| `src/components/icon-rail.tsx`       | sections, avatar, sign out           |
| `src/components/chat-list-panel.tsx` | the list, search, new chat           |
| `src/components/chat-view.tsx`       | messages and the composer            |
| `src/lib/auth-client.ts`             | the Better Auth React client         |
| `src/lib/api.ts`                     | typed, cookie-forwarding calls       |

## Notes

- **The details card's open state lives in the chat layout, not the thread.**
  A page component is remounted when you move between `/c/a` and `/c/b`, so
  `useState` there would snap the card shut on every click in the list. A
  layout is not remounted across its own routes.
- **Writes go through the browser, reads through the server.** A server
  component renders the thread; the composer `POST`s and calls
  `router.refresh()`, so there is one source of truth and no client cache to
  reconcile. It also means no optimistic echo yet — the message appears when
  the refresh lands.
- **Enter sends, Shift+Enter breaks the line.**
- **Timestamps are formatted in a fixed locale and UTC.** These components
  render on the server and again in the browser, and a machine-dependent
  string would not match.
- **A chat that is not yours renders as `notFound()`**, because the API
  answers 404 rather than 403 — the UI does not get to confirm an id exists.
- **The auth client takes no `baseURL`.** It is served from the origin it
  calls and `/api` is proxied, so the default — `/api/auth` on this origin —
  is already right in development and in production.
- **`color-scheme` is declared on `:root`.** Without it every native colour
  resolves light — which is how the account modal first rendered black
  `CanvasText` on a dark card. It fixes scrollbars and form controls too.
- **A native `<dialog>` needs `m-auto` to centre**, because Tailwind's
  preflight zeroes the `margin: auto` the user-agent stylesheet relies on.
- **Tailwind v4 has no config file.** Theme tokens are `@theme` blocks in
  `globals.css`. `--background` is the page the cards sit on and `--card` the
  cards themselves, which is why light mode's page is zinc rather than white —
  a white card needs something to sit on. The relationship inverts on dark,
  where the card is the lighter surface.
- **Pages are `force-dynamic`.** They read a per-request session, and
  otherwise `next build` would prerender them against an API that is not
  running.
- **`typecheck` runs `next typegen` first.** It writes `next-env.d.ts` and
  the route types that `tsc` needs, and both are generated, so neither is
  committed.
