import { callGcal, GCAL_TOOLS } from "./gcal.js";
import { callGmail, GMAIL_TOOLS } from "./gmail.js";
import type { NativeProvider } from "./native.js";

/**
 * Every integration this app implements itself, by the `kind` its catalog
 * entry declares.
 *
 * Its own module, rather than living in `native.ts` beside the helpers the
 * providers use: that would be a cycle — the registry importing the
 * providers importing the helpers — and a cycle that only fails at runtime,
 * when a provider builds its tool list from a half-evaluated module.
 *
 * Adding an integration is adding a line here and a catalog entry. Nothing
 * else in the app learns its name.
 */
export const NATIVE: Record<string, NativeProvider> = {
  gmail: { tools: GMAIL_TOOLS, call: callGmail },
  gcal: { tools: GCAL_TOOLS, call: callGcal },
};
