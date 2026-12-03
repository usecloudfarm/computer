import { DriveNav } from "@/components/drive-nav";
import { FileBrowser } from "@/components/file-browser";
import { FileView } from "@/components/file-view";
import { getDriveNode, getDriveUsage, isDriveFile } from "@/lib/api";

// The drive is read on every request: a folder listing is exactly the kind of
// thing that is stale the moment it is cached.
export const dynamic = "force-dynamic";

/**
 * The file manager.
 *
 * What is open comes from `?path`, so it is the server that reads the drive
 * and the browser never holds a second idea of what is in it. The sidebar and
 * the breadcrumb are then just links.
 *
 * A file is a destination exactly like a folder: the same parameter, resolved
 * by the same route, and the content pane shows the file where the listing
 * would have been. That is what makes opening a file linkable and the back
 * button correct, neither of which a modal or a new tab would give.
 */
export default async function Files({
  searchParams,
}: {
  searchParams: Promise<{ path?: string | string[] }>;
}) {
  const requested = (await searchParams).path;
  const path = typeof requested === "string" ? requested : "";
  // Both in one round of waiting: the meter does not depend on the folder.
  const [node, usage] = await Promise.all([getDriveNode(path), getDriveUsage()]);

  return (
    <>
      <DriveNav usage={usage} />
      {node === null ? (
        <section className="panel min-w-0 flex-1 items-center justify-center">
          <p className="text-sm font-medium">That path could not be opened.</p>
          <p className="text-muted mt-1 text-sm">
            {path ? `Nothing answers for ~/${path}.` : "The drive is not reachable right now."}
          </p>
        </section>
      ) : isDriveFile(node) ? (
        <FileView node={node} />
      ) : (
        <FileBrowser folder={node} />
      )}
    </>
  );
}
