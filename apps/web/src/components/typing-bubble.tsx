import { BotFace } from "@/components/bot-face";

/**
 * The agent has the message and has not answered yet.
 *
 * No bubble: a bubble is for something the agent said, and this is not
 * something it said — it is the agent itself, working. Drawing one made a
 * moment look like a message and left an empty grey shape in the thread
 * once the real reply arrived to replace it.
 *
 * So it is the agent's own face, breathing, with what it is doing beside
 * it: "Reading report.pdf", "Searching the mailbox". Three dots for thirty
 * seconds tell somebody only that the app has not crashed. Without an
 * action — a run that has not reached a tool yet — the face alone carries
 * it, which is honest: nothing worth naming has happened.
 */
export function TypingBubble({
  action,
  name,
  shape,
  colour,
}: {
  action?: string | null | undefined;
  name: string;
  shape?: number | null | undefined;
  colour?: number | null | undefined;
}) {
  return (
    <li aria-label={action ?? "Replying"} aria-live="polite" className="flex items-center gap-2.5">
      {/*
        The same face as everywhere else, breathing rather than spinning: a
        spinner says "waiting for a machine", and this is meant to read as
        somebody at work.
      */}
      <BotFace name={name} shape={shape} colour={colour} className="thinking size-7 shrink-0" />

      {action ? (
        /*
         * Keyed by the text so each new action fades in rather than
         * swapping in place, which at a tool call every few hundred
         * milliseconds reads as a flicker.
         */
        <span key={action} className="text-muted action-line text-sm">
          {action}
        </span>
      ) : null}
    </li>
  );
}
