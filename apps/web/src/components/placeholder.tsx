/** A routed section with nothing in it yet, so the rail links go somewhere. */
export function Placeholder({ title }: { title: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-muted text-sm">Nothing here yet.</p>
    </div>
  );
}
