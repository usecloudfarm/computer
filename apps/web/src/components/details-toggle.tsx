"use client";

import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";

type DetailsToggle = { open: boolean; toggle: () => void; close: () => void };

const DetailsContext = createContext<DetailsToggle | null>(null);

/**
 * Whether the details card is showing, held in the chat layout rather than in
 * the thread.
 *
 * A page component is remounted when you move between `/c/a` and `/c/b`, so
 * `useState` there resets and the card snaps shut on every click in the list.
 * A layout is not remounted across its own routes, so the preference survives
 * the way a panel toggle should — and unlike a URL param or localStorage it
 * costs no round trip and cannot flash the wrong state on first paint.
 */
export function DetailsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  const value = useMemo(
    () => ({
      open,
      toggle: () => setOpen((previous) => !previous),
      close: () => setOpen(false),
    }),
    [open],
  );

  return <DetailsContext.Provider value={value}>{children}</DetailsContext.Provider>;
}

export function useDetails(): DetailsToggle {
  const context = useContext(DetailsContext);
  if (!context) throw new Error("useDetails must be used inside DetailsProvider.");
  return context;
}
