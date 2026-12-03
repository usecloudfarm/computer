import { TaskList } from "@/components/task-list";
import { TaskNav } from "@/components/task-nav";
import { listTasks } from "@/lib/api";

// Tasks change while nobody is looking, which is the whole point of them.
export const dynamic = "force-dynamic";

/**
 * The Tasks section: filters on the left, a ticket list in the middle, and
 * one task's detail on the right when you open it.
 *
 * The filter is in the URL, so a view is a link and the sidebar is made of
 * ordinary `<Link>`s — the same arrangement as the drive.
 */
export default async function Tasks({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string | string[] }>;
}) {
  const requested = (await searchParams).filter;
  const filter = typeof requested === "string" ? requested : "all";
  const page = await listTasks(filter);

  if (!page) {
    return (
      <section className="panel min-w-0 flex-1 items-center justify-center">
        <p className="text-sm font-medium">Tasks could not be loaded.</p>
        <p className="text-muted mt-1 text-sm">The API is not reachable right now.</p>
      </section>
    );
  }

  return (
    <>
      <TaskNav counts={page.counts} />
      <TaskList page={page} />
    </>
  );
}
