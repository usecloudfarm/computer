"use client";

import { useState } from "react";
import { FileIcon } from "@/components/file-icon";
import { contentUrl, PreviewNotice } from "./chrome";
import type { DriveEntry } from "@/lib/api";

/**
 * Audio and video, in the browser's own player.
 *
 * Whether a given file plays is the browser's business, not ours: codecs
 * inside an `.mp4` vary and there is no way to know from the name. So the
 * element is given the file and asked, and `onError` is the answer — which is
 * why the fallback exists rather than a guess made up front.
 *
 * Seeking depends on the drive answering range requests. It serves the whole
 * object, so a long file may only be seekable once it has buffered.
 */
export function MediaPreview({
  entry,
  video,
  onDownload,
}: {
  entry: DriveEntry;
  video: boolean;
  onDownload: () => void;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <PreviewNotice
        entry={entry}
        title={`This ${video ? "video" : "audio file"} could not be played here.`}
        detail="The browser does not support its codec, or the file is incomplete."
        onDownload={onDownload}
      />
    );
  }

  const source = contentUrl(entry.path, true);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      {video ? (
        <video
          src={source}
          controls
          onError={() => setFailed(true)}
          className="max-h-full max-w-full rounded-lg shadow-sm"
        />
      ) : (
        <div className="flex w-full max-w-md flex-col items-center gap-4">
          <FileIcon name={entry.name} kind="file" className="size-12" />
          <p className="max-w-full truncate text-sm font-medium">{entry.name}</p>
          <audio src={source} controls onError={() => setFailed(true)} className="w-full" />
        </div>
      )}
    </div>
  );
}
