"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/**
 * The wrapper that lets a details panel arrive and leave.
 *
 * Every panel in this app is rendered as `{open ? <Panel /> : null}`, which
 * can only ever animate in: the moment it closes React takes the node out of
 * the document and there is nothing left to transition. This keeps it a
 * little longer — long enough to slide out — and then lets it go.
 *
 * Arriving is handled entirely in CSS, by `@starting-style`. Nothing here
 * schedules frames or flips classes, because that approach does not work:
 * mounting closed and opening a frame later races the first paint and loses
 * often enough that the panel simply appears at full size.
 *
 * One component for all of them rather than the same state in four files,
 * and because an app where two panels leave at different speeds reads as a
 * bug even when nobody can say why.
 */

/** In step with `--slide` in globals.css. */
const SLIDE = 260;

function reducedMotion() {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Whether this panel is arriving or taking another's place.
 *
 * Decided once, at mount, by looking for a panel already on screen. Two
 * routes can each own a panel — the Files list and the file viewer do — and
 * a double click goes through both, so the second one mounts while the
 * first is still in the document. Without this it would slide in over a
 * panel that never moved, playing the entrance twice for one gesture.
 *
 * On the server there is no document and the answer is no, which is also
 * right: a panel rendered into the first HTML of a page has nothing to
 * arrive over.
 */
function arriving() {
  return typeof document !== "undefined" && !document.querySelector(".side-panel");
}

export function SidePanel({
  open,
  width,
  children,
}: {
  open: boolean;
  /**
   * The panel's width in rem — the distance it has to travel.
   *
   * Declared rather than measured so the closed position is right on the
   * first render. The panel inside should be `w-full`: this is the one
   * place its width is stated.
   */
  width: number;
  children: ReactNode;
}) {
  const [present, setPresent] = useState(open);
  const [enter] = useState(arriving);

  /*
   * The last thing we were given, kept for the way out.
   *
   * The caller renders `null` the instant it closes, which is right for the
   * caller and useless here: an empty card sliding away is worse than no
   * animation at all. A ref rather than state because this is a cache of
   * what has already been rendered — writing it during render is what keeps
   * a live panel updating as its contents change, with no extra pass.
   */
  const kept = useRef<ReactNode>(null);
  if (open) kept.current = children;

  useEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    if (reducedMotion()) {
      setPresent(false);
      return;
    }
    const timer = setTimeout(() => setPresent(false), SLIDE);
    return () => clearTimeout(timer);
  }, [open]);

  if (!present) return null;

  return (
    <div
      className="side-panel"
      data-open={open}
      data-enter={enter}
      style={{ "--side-panel-w": `${width}rem` } as CSSProperties}
    >
      {kept.current}
    </div>
  );
}
