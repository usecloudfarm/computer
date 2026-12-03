"use client";

import { useEffect, useRef, useState } from "react";
import type { Message } from "@/lib/api";

/**
 * Two kinds of frame, kept apart on purpose.
 *
 * The transcript is state: it is stored, replayed, and the same for every
 * client. Activity is a moment — what the agent is doing right now — never
 * stored and never replayed. A client that misses one has lost nothing.
 */
type Frame =
  { type: "transcript"; messages: Message[] } | { type: "activity"; action: string | null };

/**
 * Watch one chat's agent over a socket.
 *
 * The socket goes straight to the Worker rather than through the Next rewrite,
 * which proxies HTTP but not an upgrade. A cookie would not travel to that
 * origin, so an authenticated request mints a short-lived ticket first and the
 * socket spends it.
 */
export function useChatSocket(chatId: string, initial: Message[]) {
  const [messages, setMessages] = useState(initial);
  /** What the agent is doing, or null when it is not doing anything. */
  const [action, setAction] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);

  // A new chat is a new transcript; without this the previous one would show
  // until the socket's first frame arrives.
  useEffect(() => {
    setMessages(initial);
    // Only when the chat changes: `initial` is a fresh array on every render
    // of the server component, and depending on it would clobber live
    // updates with a stale snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function connect() {
      const response = await fetch(`/api/chats/${chatId}/socket`, { method: "POST" });
      if (!response.ok || cancelled) return;

      const { url } = (await response.json()) as { url: string };
      if (cancelled) return;

      socket = new WebSocket(url);
      socketRef.current = socket;

      socket.addEventListener("open", () => setConnected(true));
      socket.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as Frame;
        if (frame.type === "transcript") setMessages(frame.messages);
        if (frame.type === "activity") setAction(frame.action);
      });
      socket.addEventListener("close", () => {
        setConnected(false);
        // A dropped socket knows nothing about what the agent is doing, and
        // a stale line left behind would be a lie until it reconnects.
        setAction(null);
        // A ticket is good for a minute, so a dropped socket reconnects by
        // asking for a new one rather than reusing a stale URL.
        if (!cancelled) retry = setTimeout(connect, 1500);
      });
    }

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(retry);
      socketRef.current = null;
      socket?.close();
    };
  }, [chatId]);

  return { messages, connected, action };
}
