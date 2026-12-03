/**
 * Which chat to reopen when you come back to the Chat section.
 *
 * A cookie rather than `localStorage`, because the thing that needs to read
 * it is the server: `/` has to decide where to send you before it renders,
 * and a value only the browser can see would mean rendering the empty state
 * first and replacing it a moment later. The id of a chat you opened is not
 * worth protecting from the browser that opened it, so it is a plain cookie
 * with no `httpOnly`.
 *
 * Nothing here trusts it. A cookie can name a chat that has since been
 * deleted, or one belonging to a different account on a shared browser, so
 * the value is checked against the signed-in person's own chats before it is
 * acted on — see the Chat index.
 */

export const LAST_CHAT_COOKIE = "cloudfarm.last_chat";

/** A year: this is a convenience, not a session. */
const MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Remember a chat, from the browser.
 *
 * `SameSite=Lax` because nothing cross-site should be able to steer where
 * the app opens, and no `Secure` flag so it also works on http://localhost.
 */
export function rememberChat(chatId: string) {
  document.cookie = `${LAST_CHAT_COOKIE}=${encodeURIComponent(chatId)}; path=/; max-age=${MAX_AGE}; samesite=lax`;
}
