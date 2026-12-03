import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { listChats } from "@/lib/api";
import { LAST_CHAT_COOKIE } from "@/lib/last-chat";

// Reads a cookie and the chat list on every request, both of which are the
// opposite of cacheable.
export const dynamic = "force-dynamic";

/**
 * The Chat section with no thread named: reopen the last one you were in.
 *
 * This is what makes the rail's Chat button feel like a section rather than a
 * link — going to Files and coming back puts you where you left off instead
 * of in front of a blank panel.
 *
 * The redirect happens here, on the server, rather than in an effect in the
 * browser. A client-side bounce would render the empty state, then the chat,
 * and push an extra entry onto the history stack that the back button would
 * walk you straight back into.
 *
 * The cookie is a hint, never an instruction. It is checked against this
 * person's own chats first, so a chat that has since been deleted — or one
 * left behind by a different account on a shared browser — falls through to
 * the empty state instead of redirecting to a 404.
 */
export default async function NoChatSelected() {
  const remembered = (await cookies()).get(LAST_CHAT_COOKIE)?.value;

  if (remembered) {
    const chats = await listChats();
    if (chats.some((chat) => chat.id === remembered)) redirect(`/c/${remembered}`);
  }

  return (
    <section className="panel text-muted min-w-0 flex-1 items-center justify-center p-8 text-sm">
      Pick a conversation, or start a new one.
    </section>
  );
}
