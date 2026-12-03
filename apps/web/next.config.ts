import type { NextConfig } from "next";

const config: NextConfig = {
  // Next writes an AGENTS.md next to this file otherwise. Generated guidance
  // in a repo that already has .claude/skills is a second thing to keep
  // correct, so it stays off.
  agentRules: false,

  // The API is a separate app (apps/api, a Worker). Proxying it under /api
  // keeps the browser on one origin, so there is no CORS to configure, no
  // absolute API URL in the client bundle, and the session cookie Better Auth
  // sets is first-party. The path is not rewritten — the Worker answers on
  // /api/* too — so Better Auth's basePath means the same thing either side.
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.CLOUDFARM_API ?? "http://localhost:8787"}/api/:path*`,
      },
    ];
  },
};

export default config;
