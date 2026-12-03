"use client";

import Link from "next/link";
import { Markdown } from "@pierre/words/react";
import { AttachmentTile } from "@/components/attachment-tile";
import { CodeBubble, parseFence } from "@/components/code-bubble";
import { ReplyChip } from "@/components/reply-chip";
import { TypingBubble } from "@/components/typing-bubble";
import { Check, CircleCheck, CircleX, Copy, Reply } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { splitIntoBubbles } from "@/lib/bubbles";
import type { Segment } from "@/lib/bubbles";
import type { Message } from "@/lib/api";

/**
 * Both sides are bubbles, told apart by colour rather than by shape: yours
 * in the agent's own colour, the agent's on the neutral grey. One palette
 * value does both, so a thread looks like the face at the top of it.
 */
export function MessageList({
  messages,
  optimistic,
  optimisticReplyTo,
  optimisticAttachments,
  awaiting,
  action,
  peerName,
  peerShape,
  peerAvatarColour,
  peerColour,
  onReply,
}: {
  messages: Message[];
  /** The chat's own colour, which its side of the conversation is drawn in. */
  peerColour: string;
  /** Typed but not yet in the transcript. */
  optimistic?: string | null;
  optimisticReplyTo?: string | null;
  optimisticAttachments?: string[];
  /** The agent has our message and has not answered. */
  awaiting?: boolean;
  /** What the agent is doing right now, when it is doing something. */
  action?: string | null | undefined;
  /**
   * The agent, so the waiting state wears its face rather than a spinner.
   *
   * `peerAvatarColour` is the numeric choice `BotFace` hashes with, not the
   * CSS colour `peerColour` carries for bubbles — two different things that
   * both describe the same agent.
   */
  peerName: string;
  peerShape?: number | null | undefined;
  peerAvatarColour?: number | null | undefined;
  onReply: (text: string) => void;
}) {
  return (
    <ol className="mx-auto flex max-w-3xl flex-col gap-6">
      {messages.map((message) =>
        message.role === "event" ? (
          <TaskCard key={message.id} message={message} />
        ) : message.role === "user" ? (
          <li key={message.id} className="flex flex-col items-end gap-1">
            {message.replyTo ? <ReplyChip excerpt={message.replyTo} /> : null}
            {message.attachments.length > 0 ? <Attachments paths={message.attachments} /> : null}
            <div
              style={{ backgroundColor: peerColour }}
              className="max-w-[80%] rounded-3xl px-4 py-2.5 text-sm whitespace-pre-wrap text-white"
            >
              {message.body}
            </div>
          </li>
        ) : (
          <AssistantMessage key={message.id} message={message} onReply={onReply} />
        ),
      )}

      {optimistic ? (
        <li className="flex flex-col items-end gap-1 opacity-60">
          {optimisticReplyTo ? <ReplyChip excerpt={optimisticReplyTo} /> : null}
          {optimisticAttachments && optimisticAttachments.length > 0 ? (
            <Attachments paths={optimisticAttachments} />
          ) : null}
          <div
            style={{ backgroundColor: peerColour }}
            className="max-w-[80%] rounded-3xl px-4 py-2.5 text-sm whitespace-pre-wrap text-white"
          >
            {optimistic}
          </div>
        </li>
      ) : null}

      {awaiting ? (
        <TypingBubble action={action} name={peerName} shape={peerShape} colour={peerAvatarColour} />
      ) : null}
    </ol>
  );
}

function AssistantMessage({
  message,
  onReply,
}: {
  message: Message;
  onReply: (text: string) => void;
}) {
  // One message, several bubbles: where the agent asked for a break with
  // `---`, and around every table and code block, which want their own
  // width and type size rather than a paragraph's.
  const segments = splitIntoBubbles(message.body);

  return (
    <li className="flex w-full flex-col items-start gap-1.5">
      {message.replyTo ? <ReplyChip excerpt={message.replyTo} /> : null}
      {segments.map((segment, index) => (
        <BubbleRow key={index} segment={segment} onReply={onReply} />
      ))}
    </li>
  );
}

/**
 * A task this agent set itself, finishing.
 *
 * Centred and small, between the bubbles rather than in them: nobody said
 * it, so it should not look like either side of the conversation. The
 * agent's own words about it arrive as the next message, which is the part
 * worth reading — this is just the marker that says when it landed.
 */
function TaskCard({ message }: { message: Message }) {
  const failed = message.task?.status === "failed";
  const Icon = failed ? CircleX : CircleCheck;

  const body = (
    <>
      <Icon
        aria-hidden
        className={`size-3.5 shrink-0 ${failed ? "text-red-500" : "text-emerald-500"}`}
        strokeWidth={2}
      />
      <span className="truncate">
        {failed ? "Task failed" : "Task completed"}
        {message.task?.description ? ` · ${message.task.description}` : ""}
      </span>
      {message.task?.shortId ? (
        <code className="shrink-0 text-[11px] opacity-70">{message.task.shortId}</code>
      ) : null}
    </>
  );

  const shell =
    "border-border text-muted inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-xs";

  return (
    <li className="flex justify-center py-1">
      {/*
        The card opens the task it is about. The agent's summary is the part
        worth reading, but the log behind it is the part worth checking, and
        the card is the only place in the thread that knows where it lives.
      */}
      {message.task?.taskId ? (
        <Link
          href={`/tasks?task=${encodeURIComponent(message.task.taskId)}`}
          title={`Open ${message.task.shortId}`}
          className={`${shell} hover:bg-accent hover:text-foreground transition-colors`}
        >
          {body}
        </Link>
      ) : (
        <span className={shell}>{body}</span>
      )}
    </li>
  );
}

/** The files that came with a message, above its bubble and right-aligned. */
function Attachments({ paths }: { paths: string[] }) {
  return (
    <div className="mb-0.5 flex max-w-[80%] flex-wrap justify-end gap-1.5">
      {paths.map((path) => (
        <AttachmentTile key={path} path={path} />
      ))}
    </div>
  );
}

/**
 * Links the agent writes open in a new tab.
 *
 * A thread is a place you are in the middle of something: following a link
 * away from it loses the conversation's scroll position, and on a reply that
 * is still being written, loses the rest of the reply. Nothing the agent
 * links to is part of this app, so there is nothing to navigate to in place.
 *
 * `rel` matters as much as `target`. These URLs come from a model, which
 * means from whatever it read, and a page opened with `target="_blank"` can
 * reach back through `window.opener` and navigate the tab it came from.
 * `noopener` severs that; `noreferrer` also keeps this app's URLs out of the
 * other site's logs.
 *
 * The renderer's hook takes an element's generated HTML and returns HTML, so
 * this matches the opening tag only — the text inside is already escaped and
 * cannot be mistaken for one.
 */
const LINKS_IN_NEW_TAB = {
  a: (html: string) =>
    // Absolute http(s) only. A relative link would be somewhere in this app,
    // and those belong in the same tab.
    /^<a\s[^>]*href="https?:/i.test(html)
      ? html.replace(/^<a\s/i, '<a target="_blank" rel="noreferrer noopener" ')
      : html,
};

/** What a bubble puts on the clipboard: the code, not the fence around it. */
function plainTextOf(segment: Segment) {
  return segment.kind === "code" ? parseFence(segment.text).code : segment.text;
}

/**
 * A bubble and the two things you can do with it.
 *
 * Per bubble rather than per message, because once a reply is split the
 * bubbles are the units a reader thinks in — the table is the thing worth
 * copying, the one step is the thing worth answering. Actions beside the
 * bubble rather than under it: a thread is a narrow column in a wide pane,
 * so the space to the right is already there, and using it keeps the
 * vertical rhythm of the conversation even while they are showing.
 */
function BubbleRow({ segment, onReply }: { segment: Segment; onReply: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Clear on unmount, or a reply that swaps this message out mid-countdown
  // leaves a timer writing to a component that is gone.
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(plainTextOf(segment));
    } catch {
      // Denied permission, or an insecure origin. Saying nothing is better
      // than a toast about a button that was never going to work here.
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  }

  /*
   * A table is not prose and should not be measured like it.
   *
   * Prose stops at 85% because a line that runs the full width of the
   * column is tiring to read. A table has no line length — it has columns,
   * and squeezing them into 85% makes it scroll sideways for no reason
   * while the space beside it sits empty. So the row is allowed the whole
   * column; the buttons keep their place because they are `shrink-0`, and
   * the bubble takes what is left.
   */
  const wide = segment.kind === "table";

  return (
    <div
      className={`flex w-full items-start gap-1 ${wide ? "" : "max-w-[85%]"}`}
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
      onFocus={() => setShowActions(true)}
      onBlur={(event) => {
        // Only when focus leaves the row entirely, not when it moves between
        // the two buttons.
        if (!event.currentTarget.contains(event.relatedTarget)) setShowActions(false);
      }}
    >
      <Bubble segment={segment} />

      {/*
        Out of the way until wanted: buttons beside every bubble are noise in
        a thread you are reading. State rather than `group-hover`, so the
        reveal is something a test can assert on, and so keyboard focus opens
        it too — there is no hover to rely on there. `mt-1.5` sits them on the
        bubble's first line rather than its top edge.
      */}
      <div
        className={`mt-1.5 flex shrink-0 items-center gap-0.5 transition-opacity ${
          showActions ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <Action onClick={copy} label={copied ? "Copied" : "Copy"}>
          {copied ? (
            <Check className="size-3.5" strokeWidth={2} />
          ) : (
            <Copy className="size-3.5" strokeWidth={1.75} />
          )}
        </Action>
        <Action onClick={() => onReply(plainTextOf(segment))} label="Reply">
          <Reply className="size-3.5" strokeWidth={1.75} />
        </Action>
      </div>
    </div>
  );
}

/**
 * Prose keeps the soft, padded bubble. A table gets the same shell with its
 * own grid stripped back to horizontal rules — the bubble is the frame, so a
 * second one around the table, and a line between every column, is drawing
 * the box twice. Code has its own component.
 */
function Bubble({ segment }: { segment: Segment }) {
  if (segment.kind === "code") return <CodeBubble text={segment.text} />;

  /*
    `allowedHtml={{}}` keeps no raw HTML at all. The renderer keeps it by
    default, and a message body is text somebody typed — on a thread this is
    the difference between Markdown and a script tag.
  */
  return (
    <div
      className={`bg-accent words bubble-prose min-w-0 text-sm ${
        segment.kind === "table"
          ? "bubble-table overflow-x-auto rounded-2xl px-4 py-2"
          : "rounded-3xl px-4 py-2.5"
      }`}
    >
      <Markdown allowedHtml={{}} components={LINKS_IN_NEW_TAB}>
        {segment.text}
      </Markdown>
    </div>
  );
}

function Action({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="text-muted hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
    >
      {children}
    </button>
  );
}
