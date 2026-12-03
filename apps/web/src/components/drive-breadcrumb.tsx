"use client";

import Link from "next/link";
import { ChevronRight, House } from "lucide-react";
import { hrefFor } from "@/components/drive-nav";

/**
 * Where you are, as links back.
 *
 * Home is an icon rather than a `~`: the tilde is the right name for it in
 * the agents' prompt and in a path, and the wrong thing to ask somebody to
 * recognise as a button.
 */
export function DriveBreadcrumb({ trail }: { trail: { name: string; path: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-0.5 text-sm">
      <Link
        href={hrefFor("")}
        title="Home"
        aria-label="Home"
        className="text-muted hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
      >
        <House className="size-4" strokeWidth={1.75} />
      </Link>
      {trail.map((step, index) => (
        <span key={step.path} className="flex min-w-0 items-center gap-0.5">
          <ChevronRight className="text-muted size-3.5 shrink-0" strokeWidth={2} />
          {index === trail.length - 1 ? (
            <span aria-current="page" className="truncate px-1.5 font-medium">
              {step.name}
            </span>
          ) : (
            <Link
              href={hrefFor(step.path)}
              className="text-muted hover:bg-accent hover:text-foreground truncate rounded-md px-1.5 py-1 transition-colors"
            >
              {step.name}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}
