"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, KeyboardEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, PanelRight, Paperclip, Reply, X } from "lucide-react";
import { AttachmentTile } from "@/components/attachment-tile";
import { Avatar } from "@/components/avatar";
import { botBubbleColour } from "@/components/bot-face";
import { ChatDetailsPanel } from "@/components/chat-details-panel";
import { SidePanel } from "@/components/side-panel";
import { useDetails } from "@/components/details-toggle";
import { MessageList } from "@/components/message-list";
import { useChatSocket } from "@/lib/use-chat-socket";
import { ProgressiveBlur } from "@/components/progressive-blur";
import type { Chat, Message } from "@/lib/api";

/**
 * Enter sends, Shift+Enter breaks the line — the convention everywhere else,
 * and a composer that needs a mouse to send is a slow composer.
 */
function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }
}

export function ChatView({ chat, messages: initialMessages }: { chat: Chat; messages: Message[] }) {
  const router = useRouter();
  const { messages, action } = useChatSocket(chat.id, initialMessages);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /**
   * The message as typed, shown before the agent has stored it. The socket
   * replaces it with the real entry a moment later; until then the thread
   * would otherwise look like the send did nothing.
   */
  const [optimistic, setOptimistic] = useState<string | null>(null);
  /** The message being answered, until it is sent or dismissed. */
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  /**
   * Files already in the drive, waiting to be named by the next message.
   *
   * Uploaded when they are picked rather than when the message is sent, so
   * the slow part is over by the time you have finished typing — and so a
   * file that will not upload says so while there is still a draft to fix.
   */
  const [attachments, setAttachments] = useState<string[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Lives in the chat layout, so it stays open as you move between threads.
  const details = useDetails();

  const last = messages.at(-1);
  /*
   * Waiting means the agent owes an answer: the transcript ends on something
   * we said, or on a task reporting back — which the agent is asked to
   * comment on, so a reply is coming either way.
   *
   * Bounded by how long ago that was. A run lives in a Durable Object, and
   * an object can be evicted or redeployed with the run still in flight; the
   * transcript then ends on a question nobody is answering any more, and an
   * unbounded check would leave the thread typing for ever. Five minutes is
   * far longer than any reply takes and far shorter than "for ever".
   */
  const TYPING_STALE_MS = 5 * 60 * 1000;
  const [now, setNow] = useState(() => Date.now());
  const owed = last?.role === "user" || last?.role === "event";
  const awaiting = owed && now - (last?.createdAt ?? 0) < TYPING_STALE_MS;

  /*
   * Re-read the clock while a reply is outstanding, so the indicator gives
   * up on its own rather than waiting for the next message to re-render.
   */
  useEffect(() => {
    if (!owed) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [owed]);

  useEffect(() => {
    // The optimistic bubble exists only until the same text comes back as a
    // real entry.
    if (optimistic && messages.some((message) => message.body === optimistic)) {
      setOptimistic(null);
    }
  }, [messages, optimistic]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  /**
   * Whether the thread should follow its own tail. True until you scroll up
   * to read something, so an answer landing while you are three screens back
   * does not drag you away from what you were reading.
   */
  const stick = useRef(true);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Grow with the text up to the max height, then scroll. Height has to be
  // reset to auto first or `scrollHeight` only ever reports the taller of the
  // two and the box can never shrink again.
  useEffect(() => {
    const field = composerRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [body]);

  /*
   * Keep the newest message in view.
   *
   * One scroll on render is not enough: the Markdown renderer fills an
   * assistant message after React has committed it, so a scroll that happens
   * first lands short and the answer grows away below the fold. A
   * ResizeObserver on the thread catches every one of those late changes —
   * markdown, a code block, the composer growing a line — and re-pins while
   * we are meant to be following.
   */
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const thread = threadRef.current;
    if (!scroller || !thread) return;

    // A chat always opens on its newest message, however far back you had
    // scrolled in the last one.
    stick.current = true;
    scroller.scrollTop = scroller.scrollHeight;

    const observer = new ResizeObserver(() => {
      if (stick.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(thread);
    return () => observer.disconnect();
  }, [chat.id]);

  // A new message, ours or the agent's, is something to follow again.
  useEffect(() => {
    stick.current = true;
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, optimistic, awaiting]);

  /*
   * Pull the chat list back in step.
   *
   * The list is rendered on the server and shows the agent's last reply, so
   * it has no idea the transcript moved — the socket belongs to this thread,
   * not to the list. Refreshing on the two transitions the list actually
   * renders (a new message, and whether a reply is owed) is cheaper than
   * giving the list a socket of its own, and it is the open chat that is
   * being looked at anyway.
   */
  /*
   * Mark this chat read, then pull the list back in step.
   *
   * Both in one effect, in that order, because the list is rendered on the
   * server: a refresh that went out before the clear landed would fetch the
   * row while it still had a count on it, and the chat you are looking at
   * would flash a badge. Awaiting the clear first makes that impossible.
   *
   * The refresh is also what moves the list's own preview and typing state
   * along — the socket belongs to this thread, not to the list.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await fetch(`/api/chats/${chat.id}/read`, { method: "POST" }).catch(() => {});
      if (!cancelled) router.refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [router, chat.id, messages.length, awaiting]);

  /**
   * Replying marks what you are answering rather than pasting it into the
   * box. The quote is not something you should have to edit around, and the
   * agent gets it either way — the server composes the model's copy and
   * keeps the two apart in the transcript.
   */
  function replyTo(text: string) {
    const first = text.split("\n").find((line) => line.trim()) ?? "";
    setReplyingTo(first.length > 140 ? `${first.slice(0, 140).trimEnd()}…` : first);
    composerRef.current?.focus();
  }

  /**
   * Put picked files in `~/Uploads` and keep the paths they landed at.
   *
   * One at a time, because the server picks a free name for each and two
   * concurrent uploads of the same filename would be given the same one.
   */
  async function attach(files: File[]) {
    if (files.length === 0) return;

    setError(null);
    setAttaching(true);
    for (const file of files) {
      const response = await fetch(`/api/drive/upload?name=${encodeURIComponent(file.name)}`, {
        method: "PUT",
        headers: file.type ? { "content-type": file.type } : {},
        body: file,
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(failure?.error ?? `Could not upload ${file.name}.`);
        continue;
      }
      const { path } = (await response.json()) as { path: string };
      setAttachments((current) => [...current, path]);
    }
    setAttaching(false);
    composerRef.current?.focus();
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || sending || attaching) return;

    setError(null);
    setSending(true);
    // Show it immediately and clear the composer: the round trip is the
    // agent's problem, not something to watch an empty box about.
    setOptimistic(trimmed);
    setBody("");
    setReplyingTo(null);
    const sent = attachments;
    setAttachments([]);

    const response = await fetch(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        body: trimmed,
        ...(replyingTo ? { replyTo: replyingTo } : {}),
        ...(sent.length > 0 ? { attachments: sent } : {}),
      }),
    });
    setSending(false);

    if (!response.ok) {
      setOptimistic(null);
      setBody(trimmed);
      setReplyingTo(replyingTo);
      // The files are already in the drive; put them back on the draft
      // rather than making somebody pick them again.
      setAttachments(sent);
      const failure = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(
        response.status === 401
          ? "Your session expired. Sign in again."
          : (failure?.error ?? `API answered ${response.status}`),
      );
    }
  }

  return (
    <>
      <section className="panel relative min-w-0 flex-1">
        {/*
          The bar floats over the thread rather than sitting above it, so the
          messages pass underneath. `pointer-events-none` on the bar itself and
          `auto` on just its controls: the empty space between them stays
          transparent to the wheel, so scrolling over the bar still scrolls the
          thread.
        */}
        <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-14 items-center gap-2 px-2">
          <ProgressiveBlur />
          {/*
            The avatar and the name are one control. Who you are talking to is
            the obvious thing to press for more about them, and a separate
            "info" affordance beside the name would only compete with it.
          */}
          <button
            type="button"
            onClick={details.toggle}
            aria-expanded={details.open}
            aria-controls="chat-details"
            title={`About ${chat.title}`}
            className="hover:bg-accent pointer-events-auto relative flex min-w-0 items-center gap-3 rounded-full px-3 py-1.5 transition-colors"
          >
            <Avatar
              name={chat.title}
              kind={chat.peerKind}
              image={chat.peerImage}
              shape={chat.avatarShape}
              colour={chat.avatarColour}
              size="size-8"
            />
            <h1 className="truncate text-sm font-medium">{chat.title}</h1>
          </button>

          <span className="flex-1" />

          <button
            type="button"
            onClick={details.toggle}
            aria-expanded={details.open}
            aria-controls="chat-details"
            title={details.open ? "Hide details" : "Show details"}
            aria-label={details.open ? "Hide details" : "Show details"}
            className={`pointer-events-auto relative flex size-7 shrink-0 items-center justify-center rounded-md transition-colors ${
              details.open
                ? "bg-accent text-foreground"
                : "text-muted hover:bg-accent hover:text-foreground"
            }`}
          >
            <PanelRight className="size-4" strokeWidth={1.75} />
          </button>
        </header>

        <div
          ref={scrollerRef}
          onScroll={(event) => {
            // Within a screen of the bottom still counts as following it.
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            stick.current = scrollHeight - scrollTop - clientHeight < 120;
          }}
          className="min-h-0 flex-1 overflow-y-auto px-5 pt-20 pb-36"
        >
          {/* One wrapper so the observer has a single node whose height is
              the thread's, whatever is inside it. */}
          <div ref={threadRef}>
            {messages.length === 0 && !optimistic ? (
              <p className="text-muted text-sm">No messages yet. Say something.</p>
            ) : (
              <MessageList
                messages={messages}
                optimistic={optimistic}
                optimisticReplyTo={replyingTo}
                optimisticAttachments={attachments}
                awaiting={awaiting}
                action={action}
                peerName={chat.title}
                peerShape={chat.avatarShape}
                peerAvatarColour={chat.avatarColour}
                peerColour={botBubbleColour(chat.title, chat.avatarColour)}
                onReply={replyTo}
              />
            )}
          </div>
        </div>

        {/*
          No rule above the composer: the thread scrolls under nothing, and the
          box's own outline is enough to separate it from the text.
        */}
        {/* Floats over the thread, like the bar, and for the same reason. */}
        <form
          onSubmit={send}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-5 pt-10 pb-5"
        >
          <ProgressiveBlur from="bottom" />
          <div
            className="raised pointer-events-auto relative mx-auto max-w-3xl rounded-2xl border bg-accent/65 backdrop-blur-xl transition-colors"
            /*
             * The focused border is a shade above the resting one, not a
             * ring. Set here rather than with a `focus-within:` class so the
             * value is the one written down, and so it cannot be lost to a
             * variant that did not make it into the stylesheet.
             */
            style={{
              borderColor: composerFocused ? "var(--border-focus)" : "var(--border)",
            }}
          >
            {/*
              Inside the box rather than floating over it: what you are
              answering is part of the message you are composing, and a
              separate pill above would read as a different control.
            */}
            {replyingTo ? (
              <div className="border-border text-muted flex items-center gap-2 border-b px-4 py-2 text-xs">
                <Reply className="size-3 shrink-0" strokeWidth={2} />
                <span className="truncate">{replyingTo}</span>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  title="Cancel reply"
                  aria-label="Cancel reply"
                  className="hover:text-foreground ml-auto shrink-0 transition-colors"
                >
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              </div>
            ) : null}

            {/*
              Inside the box, above the text, like the reply strip: these are
              part of the message being written. Each is already in the drive
              by the time it appears, so removing one only takes it off this
              message — the file stays in ~/Uploads.
            */}
            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                {attachments.map((path) => (
                  <AttachmentTile
                    key={path}
                    path={path}
                    onRemove={() =>
                      setAttachments((current) => current.filter((one) => one !== path))
                    }
                  />
                ))}
              </div>
            ) : null}

            <textarea
              ref={composerRef}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={sendOnEnter}
              onPaste={(event) => {
                // A screenshot off the clipboard is the commonest attachment
                // there is, and it never goes through a file picker.
                const files = [...event.clipboardData.files];
                if (files.length === 0) return;
                event.preventDefault();
                void attach(files);
              }}
              onFocus={() => setComposerFocused(true)}
              onBlur={() => setComposerFocused(false)}
              rows={1}
              placeholder="Send a message"
              className="max-h-48 w-full resize-none bg-transparent px-5 pt-4 pb-1 text-sm outline-none"
            />
            <div className="flex items-center gap-1 px-3 pb-3">
              <button
                type="button"
                onClick={() => picker.current?.click()}
                disabled={attaching}
                title="Attach files"
                aria-label="Attach files"
                className="text-muted hover:bg-accent hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50"
              >
                {attaching ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={2} />
                ) : (
                  <Paperclip className="size-4" strokeWidth={1.75} />
                )}
              </button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  void attach([...(event.target.files ?? [])]);
                  // Cleared, or picking the same file twice does nothing.
                  event.target.value = "";
                }}
              />

              <span className="flex-1" />

              <button
                type="submit"
                disabled={sending || attaching || body.trim().length === 0}
                title="Send"
                aria-label="Send"
                className="bg-foreground text-background flex size-8 shrink-0 items-center justify-center rounded-full transition-opacity disabled:opacity-25"
              >
                <ArrowUp className="size-4" strokeWidth={2.5} />
              </button>
            </div>
          </div>
          {error ? (
            <p className="pointer-events-auto relative mx-auto mt-2 max-w-3xl text-xs text-red-500">
              {error}
            </p>
          ) : null}
        </form>
      </section>

      <SidePanel open={details.open} width={21}>
        {details.open ? (
          <ChatDetailsPanel chat={chat} messageCount={messages.length} onClose={details.close} />
        ) : null}
      </SidePanel>
    </>
  );
}
