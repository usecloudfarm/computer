import type { ReactNode } from "react";
import { ChatListPanel } from "@/components/chat-list-panel";
import { DetailsProvider } from "@/components/details-toggle";
import { listChats, listProviders } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * The middle panel belongs to the section, not to the shell — Tasks and Files
 * will each want their own list there, so the chat list is scoped to the chat
 * routes rather than rendered beside all of them.
 */
export default async function ChatLayout({ children }: { children: ReactNode }) {
  const [chats, providers] = await Promise.all([listChats(), listProviders()]);

  return (
    <DetailsProvider>
      <ChatListPanel chats={chats} providers={providers} />
      {/* No panel wrapper here: a thread may be one card or two, depending on
          whether its details are open, and only the thread knows that. */}
      {children}
    </DetailsProvider>
  );
}
