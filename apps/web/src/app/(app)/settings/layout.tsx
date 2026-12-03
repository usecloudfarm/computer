import type { ReactNode } from "react";
import { SettingsNav } from "@/components/settings-nav";

export const dynamic = "force-dynamic";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SettingsNav />
      <section className="panel min-w-0 flex-1">{children}</section>
    </>
  );
}
