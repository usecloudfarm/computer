/**
 * The integrations this app knows how to connect.
 *
 * Every entry is data, not code: a name, a line of description, how it
 * authenticates, and where its MCP server lives. Adding an integration is
 * adding an object here — nothing else in the app knows the names of any of
 * them, so the catalog can grow without the agent, the API or the UI
 * learning anything new.
 *
 * The one thing that does vary is how you get in, and there are only two
 * shapes of that worth modelling:
 *
 *   - `apiKey`: the person pastes a key, we seal it, and every request
 *     carries it. Firecrawl works this way.
 *   - `oauth`: the server owns the consent screen. We hand the browser an
 *     authorization URL, the person approves, and the MCP client keeps the
 *     tokens. Google's Gmail and Calendar servers work this way.
 *
 * A third kind — a server needing no credentials at all — is the `apiKey`
 * kind with `optional: true`, rather than a case of its own.
 */

/**
 * The shelves of the catalog.
 *
 * Listed in full, including the ones nothing sits on yet. A sidebar that
 * only showed what exists today would make the app look finished at three
 * integrations; showing the whole shape says what this is going to be, and
 * tells somebody looking for Slack that it is coming rather than that it was
 * never considered.
 *
 * `icon` is a lucide name the UI resolves — the catalog stays data, and the
 * web app owns what a glyph looks like.
 */
export type CategoryId =
  | "email"
  | "communication"
  | "documents"
  | "projects"
  | "developer"
  | "research"
  | "crm"
  | "finance"
  | "design"
  | "automation";

export type Category = {
  id: CategoryId;
  label: string;
  /** One line, for the empty state of a shelf nothing is on yet. */
  blurb: string;
  icon: string;
};

export const CATEGORIES: Category[] = [
  {
    id: "email",
    label: "Email & Calendar",
    blurb: "Mail, invitations and schedules.",
    icon: "mail",
  },
  {
    id: "communication",
    label: "Communication",
    blurb: "Slack, Discord and Teams are on the way.",
    icon: "message-circle",
  },
  {
    id: "documents",
    label: "Documents & Notes",
    blurb: "Notion, Drive and Docs are on the way.",
    icon: "file-text",
  },
  {
    id: "projects",
    label: "Project tracking",
    blurb: "Linear, Jira and Asana are on the way.",
    icon: "kanban",
  },
  { id: "developer", label: "Developer", blurb: "Code, docs and deployments.", icon: "code" },
  {
    id: "research",
    label: "Research & Web",
    blurb: "Searching and reading the web.",
    icon: "globe",
  },
  {
    id: "crm",
    label: "CRM & Sales",
    blurb: "HubSpot and Salesforce are on the way.",
    icon: "handshake",
  },
  {
    id: "finance",
    label: "Finance",
    blurb: "Stripe and QuickBooks are on the way.",
    icon: "banknote",
  },
  { id: "design", label: "Design", blurb: "Figma and Canva are on the way.", icon: "palette" },
  {
    id: "automation",
    label: "Automation",
    blurb: "Zapier and n8n are on the way.",
    icon: "workflow",
  },
];

export type IntegrationCategory = CategoryId;

export type IntegrationAuth =
  | {
      /** Nothing to supply: the server is open. One click connects it. */
      kind: "open";
      docs: string;
    }
  | {
      kind: "apiKey";
      /** What the field is called on the provider's own site. */
      label: string;
      placeholder: string;
      /** Where to go and get one. */
      docs: string;
      /** Some servers answer without a key, with less to offer. */
      optional?: boolean;
    }
  | {
      kind: "oauth";
      /**
       * Whose OAuth this is. Several integrations can share one client —
       * Gmail and Calendar are both Google — so the credentials are stored
       * per provider, not per integration, and connecting the second one
       * asks for nothing.
       */
      provider: "google";
      authorizeUrl: string;
      tokenUrl: string;
      scopes: string[];
      docs: string;
      /** Shown in the UI, because this cannot be discovered or guessed. */
      prerequisite?: string;
    };

export type Integration = {
  /** Stable, lowercase: the key everything else stores and routes by. */
  id: string;
  name: string;
  /** One line. The catalog row has room for no more. */
  tagline: string;
  category: CategoryId;
  auth: IntegrationAuth;
  /**
   * How the tools are reached.
   *
   * `mcp` is a remote Streamable HTTP server. `gmail` is this app's own
   * implementation over the Gmail REST API — see integrations/gmail.ts for
   * why that beat Google's hosted MCP server. The agent cannot tell the
   * difference: both answer the same search-and-call surface.
   */
  server: { kind?: "mcp" | "gmail" | "gcal"; url: string };
  /** What the tools are good for, shown when the agent searches them. */
  describes: string;
};

/**
 * Google's one-page setup: it creates the project, enables the Gmail and
 * Calendar APIs and their MCP services, and makes a web OAuth client with
 * the AI-agent flag already ticked. Every other route through the console
 * is five pages and three chances to miss that flag.
 */
const QUICK_SETUP =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true";

export const CATALOG: Integration[] = [
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    tagline: "Search Cloudflare's documentation",
    category: "developer",
    auth: {
      kind: "open",
      docs: "https://developers.cloudflare.com/agents/model-context-protocol/",
    },
    server: { url: "https://docs.mcp.cloudflare.com/mcp" },
    describes: "Searching Cloudflare's product documentation and fetching pages from it.",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    tagline: "Ask questions about any GitHub repository",
    category: "developer",
    auth: { kind: "open", docs: "https://deepwiki.com" },
    server: { url: "https://mcp.deepwiki.com/mcp" },
    describes:
      "Reading the structure of a public GitHub repository and answering questions about its code.",
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    tagline: "Search the web, scrape and crawl pages",
    category: "research",
    auth: {
      kind: "apiKey",
      label: "Firecrawl API key",
      placeholder: "fc-…",
      docs: "https://www.firecrawl.dev/app/api-keys",
      /*
       * Not optional, whatever the marketing says. The server will list its
       * tools to anybody and then refuse every call with "anonymous keyless
       * access is unavailable", so connecting without a key produces an
       * integration that looks connected and does nothing.
       */
    },
    server: { url: "https://mcp.firecrawl.dev/v2/mcp" },
    describes:
      "Web search, scraping a page to markdown, crawling a site, and extracting structured data from pages.",
  },
  {
    id: "gmail",
    name: "Gmail",
    tagline: "Search, read and draft email",
    category: "email",
    auth: {
      kind: "oauth",
      provider: "google",
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      /*
       * The three the Gmail MCP server documents. `modify` alone is not
       * enough — its tools are split across read, compose and modify, and a
       * missing scope fails at the call rather than at consent.
       * `gmail.settings.basic` is left out: it only serves `create_filter`,
       * and asking for a settings scope to connect an inbox reads badly on
       * the consent screen.
       */
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.compose",
        "https://www.googleapis.com/auth/gmail.modify",
      ],
      docs: QUICK_SETUP,
      prerequisite:
        "Needs a Google OAuth client with \u201cUse this client for an AI-powered agent\u201d ticked.",
    },
    /*
     * Ours, not Google's hosted MCP server.
     *
     * That server answers `tools/list` with HTTP 403 and a valid body,
     * needs `gmailmcp.googleapis.com` enabled on top of the Gmail API,
     * rejects OAuth clients not flagged as AI agents, and hides send, reply
     * and forward behind a form-elicitation round trip an unattended agent
     * cannot complete. The REST API underneath has none of those problems
     * and is already enabled for anybody who finished the OAuth flow.
     */
    server: { kind: "gmail", url: "https://gmail.googleapis.com/gmail/v1" },
    describes:
      "Searching and reading Gmail, managing labels, and writing drafts. It cannot send, reply or forward — leave the sending to the person.",
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    tagline: "Read and manage events",
    category: "email",
    auth: {
      kind: "oauth",
      provider: "google",
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
      docs: QUICK_SETUP,
      prerequisite:
        "Needs a Google OAuth client with \u201cUse this client for an AI-powered agent\u201d ticked.",
    },
    /** Ours, for the same reasons as Gmail. See integrations/gcal.ts. */
    server: { kind: "gcal", url: "https://www.googleapis.com/calendar/v3" },
    describes:
      "Reading calendars, finding free time, and creating or changing events. It never emails attendees and cannot delete an event.",
  },
];

export function integrationById(id: string): Integration | undefined {
  return CATALOG.find((one) => one.id === id);
}
