"use client";

import { useEffect } from "react";
import { rememberChat } from "@/lib/last-chat";

/**
 * Records the open chat, so the Chat section reopens it next time.
 *
 * Renders nothing. It is a component rather than a hook inside `ChatView` so
 * that the thread page — the one route that knows a chat is open — is the
 * thing that declares it, and nothing about the chat UI has to care.
 */
export function RememberChat({ chatId }: { chatId: string }) {
  useEffect(() => {
    rememberChat(chatId);
  }, [chatId]);

  return null;
}
