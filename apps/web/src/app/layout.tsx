import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ReactGrab } from "@/components/react-grab";
// The renderer's own styles first, so the sheet below can override them.
import "@pierre/words/styles.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "cloudfarm",
  description: "A fast computer with the right tools for every agent",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
        <ReactGrab />
      </body>
    </html>
  );
}
