"use client";

import { useCallback, useState } from "react";
import { Plug } from "lucide-react";

/**
 * A custom server's icon, from our own storage.
 *
 * It used to come straight from the server's domain — `https://<host>/favicon.ico`
 * — which meant a request to somebody else's site for every row the Apps
 * page drew. That is slow when they are far away, slower when they are
 * slow, and a blank square until it resolves.
 *
 * Now the favicon is fetched once, when the server is connected, and kept
 * beside the row. This asks our own API for it: one same-origin request,
 * cached for a week, and nothing to wait on when it is not there.
 */
export function ServerIcon({ id, className = "" }: { id: string; className?: string }) {
  const [failed, setFailed] = useState(false);

  /*
   * A ref as well as `onError`, because the image is in the server-rendered
   * HTML: the browser starts fetching it and has already given up by the
   * time React attaches a handler, so the error event is never heard and a
   * broken-image glyph sits there instead. An image that failed reports
   * `complete` with no intrinsic size, which is the only way to ask after
   * the fact.
   */
  const checkAlreadyFailed = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth === 0) setFailed(true);
  }, []);

  return (
    <span
      className={`bg-card border-border flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${className}`}
    >
      {failed ? (
        <Plug className="text-muted size-4" strokeWidth={1.75} />
      ) : (
        <img
          ref={checkAlreadyFailed}
          src={`/api/integrations/custom/${id}/icon`}
          alt=""
          width={20}
          height={20}
          onError={() => setFailed(true)}
          className="size-5 object-contain"
        />
      )}
    </span>
  );
}
