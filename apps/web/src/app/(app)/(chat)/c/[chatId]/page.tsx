import { notFound } from "next/navigation";
import { ChatView } from "@/components/chat-view";
import { RememberChat } from "@/components/remember-chat";
import { getChat } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function ChatPage({ params }: { params: Promise<{ chatId: string }> }) {
  const { chatId } = await params;
  const thread = await getChat(chatId);
  // The API answers 404 for a chat that is someone else's, so "not yours" and
  // "not there" are the same page — nothing here confirms a chat exists.
  if (!thread) notFound();

  return (
    <>
      {/*
        Recorded here rather than in the view: this is the route that knows a
        chat is open, and `/` uses it to reopen the same one when you come
        back to Chat from somewhere else.
      */}
      <RememberChat chatId={chatId} />
      <ChatView chat={thread.chat} messages={thread.messages} />
    </>
  );
}
