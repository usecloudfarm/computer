import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { IconRail } from "@/components/icon-rail";
import { getUser } from "@/lib/api";

// The shell reads the session on every request.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getUser();
  if (!user) redirect("/sign-in");

  // One screen, columns side by side, each scrolling on its own: `h-screen`
  // here plus the `panel` utility's `min-height: 0` on the panes, or a long
  // thread would stretch the page instead of its own card.
  //
  // The rail is not a card. It sits flush on the page background so the two
  // cards are the things that read as raised; a third card around a column of
  // icons would just be another border to look past.
  //
  // One gutter, used everywhere: 6px between the two cards, and the same 6px
  // above, below and to the right of them. No left padding, because the rail
  // already carries that gutter inside its own width — which is what lets its
  // icons centre against the window edge and the card rather than against the
  // rail's box. Change `p-1.5`/`gap-1.5` here and the rail's width in
  // icon-rail.tsx together.
  return (
    <div className="flex h-screen overflow-hidden">
      <IconRail user={user} />
      <div className="flex min-h-0 min-w-0 flex-1 gap-1.5 p-1.5 pl-0">{children}</div>
    </div>
  );
}
