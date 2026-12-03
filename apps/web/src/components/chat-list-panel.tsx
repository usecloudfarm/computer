"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { NewAgentDialog } from "@/components/new-agent-dialog";
import { ProgressiveBlur } from "@/components/progressive-blur";
import type { Chat, ProviderSummary } from "@/lib/api";

export function ChatListPanel({
  chats,
  providers,
}: {
  chats: Chat[];
  providers: ProviderSummary[];
}) {
  const params = useParams<{ chatId?: string }>();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");

  const listRef = useRef<HTMLUListElement>(null);
  /*
   * The header floats over the list, so the list needs to know how tall it
   * is to start below it. Measured rather than written down: the bar is a
   * title row plus a search field, and a hardcoded padding would be a second
   * place to remember whenever either of them changes.
   */
  const headerRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => setHeaderHeight(header.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const [rows, setRows] = useState<{ top: number; height: number }[]>([]);
  const [hovered, setHovered] = useState<number | null>(null);
  // Kept after the pointer leaves, so the highlight fades out where it was
  // rather than sliding back to the top of the list on its way out.
  const lastHovered = useRef(0);

  const needle = query.trim().toLowerCase();
  const visible = needle
    ? chats.filter((chat) => chat.title.toLowerCase().includes(needle))
    : chats;

  const activeIndex = visible.findIndex((chat) => chat.id === params.chatId);

  /*
   * One highlight that travels, rather than a background on each row that
   * fades in wherever the pointer lands. Rows cannot animate between each
   * other — they are separate elements — so the thing that moves has to be a
   * single element behind them, and it needs to know where each row is.
   *
   * Measured rather than derived from a row height: a wrapped name or a
   * different avatar size would quietly desynchronise arithmetic, and this
   * cannot.
   */
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const measure = () => {
      const base = list.getBoundingClientRect().top;
      setRows(
        // The rows only — `children` also holds the two highlights, which
        // would shift every index by two and give the active one a height of
        // zero.
        [...list.querySelectorAll("li")].map((row) => {
          const box = row.getBoundingClientRect();
          return { top: box.top - base, height: box.height };
        }),
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [visible]);

  const hoverIndex = hovered ?? lastHovered.current;
  const slide = (index: number) => {
    const row = rows[index];
    return row ? { transform: `translateY(${row.top}px)`, height: `${row.height}px` } : {};
  };

  return (
    <aside className="panel relative w-84 shrink-0">
      {/*
        No rule under the header: the card's own edge already separates the
        list from everything else, and a second line inside it just divides
        one surface twice. What separates them instead is the blur — the rows
        pass under the bar and fade out, the way the thread does under the
        chat's own bar.

        `pointer-events-none` on the bar and `auto` on its controls, so the
        empty space between the title and the + button stays transparent to
        the wheel and scrolling over the bar still scrolls the list.
      */}
      <header
        ref={headerRef}
        /*
         * `px-2` to match the list below, so the search field lines up with
         * the edges of the rows rather than being inset past them. The title
         * row adds its own `px-2` back, because a heading belongs on the
         * card's own margin, not on the rows'.
         */
        className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col gap-2 px-2 pt-3 pb-2"
      >
        <ProgressiveBlur />
        <div className="pointer-events-auto relative flex h-7 items-center justify-between gap-2 px-2">
          <h2 className="text-sm font-medium">Chats</h2>
          <button
            type="button"
            onClick={() => setCreating(true)}
            aria-haspopup="dialog"
            title="New agent"
            aria-label="New agent"
            className="text-muted hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors disabled:opacity-50"
          >
            <Plus className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="pointer-events-auto relative">
          <Search
            aria-hidden
            className="text-muted pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
            strokeWidth={2}
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="well bg-accent/70 focus:bg-accent placeholder:text-muted border-border w-full rounded-full border py-1.5 pr-3 pl-8.5 text-sm outline-none transition-colors"
          />
        </div>
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
        style={{ paddingTop: headerHeight }}
      >
        {visible.length === 0 ? (
          <p className="text-muted px-2 py-4 text-sm">
            {chats.length === 0 ? "No chats yet." : `Nothing matches “${query.trim()}”.`}
          </p>
        ) : (
          <ul
            ref={listRef}
            onMouseLeave={() => setHovered(null)}
            className="relative flex flex-col gap-0.5"
          >
            {/*
              Both highlights stay mounted and only move, because an element
              that unmounts and remounts elsewhere has no previous position to
              animate from — it would blink rather than travel. The active one
              is slower: a click is a longer move than a hover and reads
              better taking its time.
            */}
            <span
              aria-hidden
              style={{ ...slide(activeIndex), opacity: rows[activeIndex] ? 1 : 0 }}
              className="bg-accent pointer-events-none absolute inset-x-0 top-0 rounded-2xl transition-[transform,height,opacity] duration-300 ease-out"
            />
            <span
              aria-hidden
              style={{
                ...slide(hoverIndex),
                opacity: hovered !== null && hovered !== activeIndex ? 1 : 0,
              }}
              className="bg-accent/55 pointer-events-none absolute inset-x-0 top-0 rounded-2xl transition-[transform,height,opacity] duration-200 ease-out"
            />

            {visible.map((chat, index) => {
              const active = params.chatId === chat.id;
              return (
                <li
                  key={chat.id}
                  onMouseEnter={() => {
                    lastHovered.current = index;
                    setHovered(index);
                  }}
                  className="relative"
                >
                  <Link
                    href={`/c/${chat.id}`}
                    aria-current={active ? "page" : undefined}
                    className="chat-row relative flex items-center gap-3 rounded-2xl px-2 py-2"
                  >
                    <Avatar
                      name={chat.title}
                      kind={chat.peerKind}
                      image={chat.peerImage}
                      shape={chat.avatarShape}
                      colour={chat.avatarColour}
                    />
                    {/* min-w-0, or the flex child refuses to shrink and the
                        name pushes the row wider instead of truncating. */}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {/*
                        An unread chat is heavier, not coloured: weight reads
                        at a glance down a column of names, and survives being
                        the active row, which already owns the background.
                      */}
                      <span
                        className={`truncate text-sm ${chat.unread > 0 ? "font-semibold" : ""}`}
                      >
                        {chat.title}
                      </span>
                      <Preview chat={chat} />
                    </span>

                    {chat.unread > 0 ? (
                      <span
                        aria-label={`${chat.unread} unread`}
                        className="bg-foreground text-background flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium tabular-nums"
                      >
                        {chat.unread > 99 ? "99+" : chat.unread}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <NewAgentDialog providers={providers} open={creating} onClose={() => setCreating(false)} />
    </aside>
  );
}

/**
 * The second line of a row: what the agent last said, or that it is saying
 * something.
 *
 * A time was there before and it was the wrong thing to show. Every row in
 * this list is the same age as its last message, so the timestamps were a
 * column of near-identical strings that answered a question nobody asks of
 * their own chat list. What the agent said last is the thing you are
 * scanning for.
 */
function Preview({ chat }: { chat: Chat }) {
  /*
   * What is unread outranks what was said.
   *
   * Once there is something waiting, the useful line is how much of it there
   * is — the words themselves are one tap away, and a preview of the newest
   * reply reads as though you have already seen it.
   */
  if (chat.unread > 0) {
    return (
      <span className="text-foreground truncate text-xs font-medium">
        {chat.unread === 1 ? "1 new message" : `${chat.unread} new messages`}
      </span>
    );
  }

  if (chat.awaitingReply) {
    return (
      <span className="text-muted flex items-center gap-1 text-xs">
        Typing
        {/*
          Three dots that fade in turn, rather than a literal "...". The
          delays are inline because they are per-dot and there are three of
          them — a utility class each would be three classes used once.
        */}
        <span aria-hidden className="inline-flex gap-0.5">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="bg-muted size-1 animate-pulse rounded-full"
              style={{ animationDelay: `${dot * 160}ms` }}
            />
          ))}
        </span>
      </span>
    );
  }

  /*
   * No preview is not the same as no messages.
   *
   * A chat that predates this column has a transcript the list cannot see,
   * and the API fills the preview in the first time the chat is opened. Until
   * then the honest thing to show is the one fact the row does have — when it
   * was last active — rather than claiming it is empty.
   */
  if (!chat.lastReply) {
    return (
      <time className="text-muted text-xs" dateTime={new Date(chat.updatedAt).toISOString()}>
        {formatWhen(chat.updatedAt)}
      </time>
    );
  }

  return <span className="text-muted truncate text-xs">{chat.lastReply}</span>;
}

/**
 * A fixed locale, not the viewer's: this component renders on the server and
 * again in the browser, and a machine-dependent string would not match.
 */
function formatWhen(timestamp: number) {
  const date = new Date(timestamp);
  const sameDay = new Date().toDateString() === date.toDateString();
  return sameDay
    ? date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
