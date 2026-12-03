"use client";

import { useEffect } from "react";

/**
 * React Grab: hover any element, press ⌘C, and the clipboard gets that
 * element plus its component stack with source locations — context to paste
 * into a coding agent.
 *
 * Imported from node_modules rather than the CDN script the README suggests,
 * so it works offline and the version is the one in package.json. The import
 * is dynamic and inside a `NODE_ENV` check the bundler folds at build time,
 * which is what keeps a devDependency out of the production graph. Importing
 * it is all that is needed — the module installs itself when it sees a
 * `window`.
 */
export function ReactGrab() {
  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      void import("react-grab");
    }
  }, []);

  return null;
}
