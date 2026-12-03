import type { ReactNode } from "react";

/** One settings category: a heading, a sentence, and the controls under it. */
export function SettingsPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <>
      <header className="flex h-14 shrink-0 items-center px-6">
        <h1 className="text-sm font-medium">{title}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        <div className="mx-auto flex max-w-2xl flex-col gap-6">
          <p className="text-muted text-sm">{description}</p>
          {children}
        </div>
      </div>
    </>
  );
}
