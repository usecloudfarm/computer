"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ExternalLink, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { ConnectAppButton, ConnectAppDialog } from "@/components/connect-app-dialog";
import { ServerIcon } from "@/components/server-icon";
import { DialogShell } from "@/components/dialogs";
import { IntegrationIcon } from "@/components/integration-icon";
import type { CategoryState, CustomServerState, IntegrationState } from "@/lib/api";

/**
 * The app catalog.
 *
 * Two columns of rows grouped into sections, each row an icon, a name, a
 * line about it and one button on the right. A catalog is something you
 * skim for the one thing you came for, so every row is the same height and
 * says the same three things in the same places.
 *
 * The `+` does whatever that app needs: a key goes in a small dialog, and
 * OAuth hands the browser to the provider. The row does not know which —
 * the catalog entry does, which is the point of it being data.
 */
export function IntegrationCatalog({
  integrations,
  categories,
  servers,
}: {
  integrations: IntegrationState[];
  categories: CategoryState[];
  /** Servers added by URL. Not in the catalog, because nobody wrote them down. */
  servers: CustomServerState[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const selected = params.get("category");
  const [query, setQuery] = useState("");
  const [connecting, setConnecting] = useState<IntegrationState | null>(null);
  /** The provider whose OAuth client we still need, and what to register. */
  const [needsClient, setNeedsClient] = useState<NeedsClient | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingServer, setEditingServer] = useState<CustomServerState | null>(null);

  /*
   * A failed authorization comes back as a redirect, not a response.
   *
   * Google sends the person to `/apps?failed=…&why=…` when consent is
   * refused or the client is wrong — most often because the client id and
   * secret were mistyped, or the redirect URI was not registered. Showing
   * the reason and reopening the credentials dialog is the difference
   * between a fixable mistake and a dead end: nothing else in the UI lets
   * you replace a client once one is stored.
   */
  const failedId = params.get("failed");
  const why = params.get("why");
  useEffect(() => {
    if (!failedId) return;
    const integration = integrations.find((one) => one.id === failedId);
    setError(why ?? `Could not connect ${integration?.name ?? failedId}.`);
    if (integration?.authKind === "oauth") {
      setNeedsClient({
        integration,
        detail: {
          provider: "google",
          redirectUri: `${window.location.origin}/api/integrations/${integration.id}/callback`,
          docs: integration.docs,
          scopes: [],
        },
      });
    }
  }, [failedId, why, integrations]);

  const needle = query.trim().toLowerCase();
  const visible = integrations
    .filter((one) =>
      selected === null
        ? true
        : selected === "connected"
          ? one.connected
          : one.category === selected,
    )
    .filter((one) => (needle ? `${one.name} ${one.tagline}`.toLowerCase().includes(needle) : true));

  const byId = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories],
  );

  /*
   * Grouped into shelves, in the catalog's own order. An empty shelf is
   * dropped here and handled as its own state below, because "coming soon"
   * is a different sentence from "no results".
   */
  const sections = useMemo(() => {
    const groups = new Map<string, IntegrationState[]>();
    for (const one of visible) {
      const list = groups.get(one.category) ?? [];
      list.push(one);
      groups.set(one.category, list);
    }
    return [...groups.entries()].toSorted(
      (a, b) =>
        categories.findIndex((c) => c.id === a[0]) - categories.findIndex((c) => c.id === b[0]),
    );
  }, [visible, categories]);

  const shelf = selected && selected !== "connected" ? byId.get(selected) : undefined;
  /** The "what have I connected" view, which reads as a list rather than a catalogue. */
  const connectedView = selected === "connected";

  /*
   * One ordering for the whole list: anything wanting attention, then the
   * most recently connected.
   *
   * Both halves earn their place. A connection that never finished is the
   * only row you can act on, so it goes where the eye lands first. After
   * that, recency beats the alphabet — the app somebody just added is the
   * one they came back to check, and a name they chose months ago is not
   * something they are hunting for in a list of five.
   */
  const connectedRows = useMemo(() => {
    type Entry =
      | { kind: "app"; at: number; attention: boolean; app: IntegrationState }
      | { kind: "server"; at: number; attention: boolean; server: CustomServerState };

    const rows: Entry[] = [
      ...visible.map((app): Entry => ({
        kind: "app",
        at: app.connectedAt ?? 0,
        attention: app.status === "pending",
        app,
      })),
      ...servers.map((server): Entry => ({
        kind: "server",
        at: server.connectedAt,
        attention: server.status === "pending",
        server,
      })),
    ];

    return rows.toSorted((a, b) => {
      if (a.attention !== b.attention) return a.attention ? -1 : 1;
      return b.at - a.at;
    });
  }, [visible, servers]);

  async function connect(integration: IntegrationState, key?: string) {
    setBusy(integration.id);
    setError(null);

    const response = await fetch(`/api/integrations/${integration.id}/connect`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(key === undefined ? {} : { key }),
    });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? `Could not connect ${integration.name}.`);
      setBusy(null);
      return;
    }

    const body = (await response.json()) as {
      authUrl?: string | null;
      needsClient?: NeedsClient["detail"];
    };
    setBusy(null);
    setConnecting(null);

    /*
     * Google has no dynamic client registration, so the first OAuth
     * connection stops here and asks for a client. Surfacing it as a step
     * rather than an error is the difference between "set this up" and a
     * redirect that dies on Google's side with a message nobody can act on.
     */
    if (body.needsClient) {
      setNeedsClient({ integration, detail: body.needsClient });
      return;
    }

    // OAuth: the provider owns the next step, so hand the browser over.
    if (body.authUrl) {
      window.location.href = body.authUrl;
      return;
    }
    router.refresh();
  }

  async function remove(integration: IntegrationState) {
    setBusy(integration.id);
    await fetch(`/api/integrations/${integration.id}`, { method: "DELETE" });
    setBusy(null);
    router.refresh();
  }

  return (
    <section className="panel min-w-0 flex-1">
      <header className="flex shrink-0 flex-col gap-1 px-6 pt-5 pb-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">Apps</h1>
          <span className="flex-1" />
          <div className="relative w-64">
            <Search
              aria-hidden
              className="text-muted pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
              strokeWidth={2}
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search apps"
              aria-label="Search apps"
              className="well bg-accent/70 focus:bg-accent border-border h-8.5 w-full rounded-full border pr-3 pl-8.5 text-sm outline-none transition-colors"
            />
          </div>
          <ConnectAppButton onClick={() => setAdding(true)} />
        </div>
        <p className="text-muted text-sm">
          Connect apps to let your agents work across your tools.
        </p>
        {error ? <p className="text-xs text-red-500">{error}</p> : null}
      </header>

      <ConnectAppDialog open={adding} onClose={() => setAdding(false)} />
      <ConnectAppDialog
        open={editingServer !== null}
        server={editingServer}
        onClose={() => setEditingServer(null)}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        {/*
          What this account added itself, above the catalog. A server
          somebody typed in is the one they are most likely to have come
          back for, and it exists nowhere else in this page.
        */}
        {sections.length === 0 ? (
          /*
           * Three different kinds of nothing, which deserve three different
           * sentences: a search that found none, a shelf with nothing on it
           * yet, and nothing connected.
           */
          needle ? (
            <p className="text-muted py-8 text-sm">Nothing matches “{query.trim()}”.</p>
          ) : shelf ? (
            <div className="py-10">
              <p className="text-sm font-medium">{shelf.label} is on the way</p>
              <p className="text-muted mt-1 text-sm">{shelf.blurb}</p>
            </div>
          ) : selected === "connected" ? (
            <p className="text-muted py-8 text-sm">
              Nothing connected yet. Pick an app and your agents can use it.
            </p>
          ) : (
            <p className="text-muted py-8 text-sm">No apps here yet.</p>
          )
        ) : connectedView ? (
          /*
           * One list, no shelves.
           *
           * The catalogue is grouped because you are looking for something
           * you have not got yet, and the shelf narrows the search. This
           * view answers a different question — what have I given access
           * to — where the headings only break one short list into four
           * shorter ones. Servers added by URL sit in it too: they are
           * connected accounts like any other.
           */
          <ul className="flex flex-col gap-1">
            {connectedRows.map((row) =>
              row.kind === "app" ? (
                <Row
                  key={row.app.id}
                  integration={row.app}
                  busy={busy === row.app.id}
                  onConnect={() =>
                    row.app.authKind === "oauth" ? void connect(row.app) : setConnecting(row.app)
                  }
                  onRemove={() => void remove(row.app)}
                />
              ) : (
                <CustomServerRow
                  key={row.server.id}
                  server={row.server}
                  busy={busy === row.server.id}
                  onEdit={() => setEditingServer(row.server)}
                  onAuthenticate={async () => {
                    setBusy(row.server.id);
                    setError(null);
                    const response = await fetch(
                      `/api/integrations/custom/${row.server.id}/authorize`,
                      { method: "POST" },
                    );
                    const body = (await response.json().catch(() => null)) as {
                      authUrl?: string;
                      error?: string;
                    } | null;
                    setBusy(null);
                    if (body?.authUrl) {
                      window.location.href = body.authUrl;
                      return;
                    }
                    setError(body?.error ?? `The server answered ${response.status}.`);
                  }}
                  onRemove={async () => {
                    setBusy(row.server.id);
                    await fetch(`/api/integrations/custom/${row.server.id}`, { method: "DELETE" });
                    setBusy(null);
                    router.refresh();
                  }}
                />
              ),
            )}
          </ul>
        ) : (
          sections.map(([category, items]) => (
            <section key={category} className="mb-8">
              <h2 className="mb-3 text-sm font-medium">{byId.get(category)?.label ?? category}</h2>
              {/*
                Two columns while browsing, one while reviewing.
                
                The catalog is something you skim for the one app you came
                for, which two columns suit. "Connected" is the opposite
                question — what have I already given access to — and that is
                a list you read down, where every row lines up and nothing
                is hiding in a second column.
              */}
              <ul
                className={
                  connectedView
                    ? "flex flex-col gap-1"
                    : "grid grid-cols-1 gap-x-10 gap-y-1 xl:grid-cols-2"
                }
              >
                {items.map((integration) => (
                  <Row
                    key={integration.id}
                    integration={integration}
                    busy={busy === integration.id}
                    onConnect={() =>
                      integration.authKind === "oauth"
                        ? void connect(integration)
                        : setConnecting(integration)
                    }
                    onRemove={() => void remove(integration)}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <ClientDialog
        request={needsClient}
        onSaved={() => {
          const integration = needsClient?.integration;
          setNeedsClient(null);
          // Straight on to consent: they asked to connect, not to configure.
          if (integration) void connect(integration);
        }}
        onClose={() => setNeedsClient(null)}
      />

      <KeyDialog
        integration={connecting}
        busy={busy !== null}
        onSubmit={(key) => {
          if (connecting) void connect(connecting, key);
        }}
        onClose={() => setConnecting(null)}
      />
    </section>
  );
}

/**
 * Whether a connection is live, as a dot.
 *
 * A tick says "this was done"; a dot says "this is on", which is the
 * question somebody scanning their connected apps is actually asking. It
 * also leaves room for the state in between — a connection that was started
 * and never finished — which a tick cannot express at all and which used to
 * look exactly like a working one.
 *
 * The halo is the dot's own colour at low opacity rather than a shadow, so
 * it reads as lit rather than raised, and stays legible on both themes.
 */
function StatusDot({ pending }: { pending: boolean }) {
  return (
    <span
      aria-hidden
      title={pending ? "Not finished" : "Active"}
      className={`size-1.5 shrink-0 rounded-full ${
        pending
          ? "bg-amber-500 ring-3 ring-amber-500/20"
          : "bg-emerald-500 ring-3 ring-emerald-500/20"
      }`}
    />
  );
}

function Row({
  integration,
  busy,
  onConnect,
  onRemove,
}: {
  integration: IntegrationState;
  busy: boolean;
  onConnect: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="group hover:bg-accent/40 flex items-center gap-3 rounded-xl py-2.5 pr-2 pl-2 transition-colors">
      <IntegrationIcon id={integration.id} />

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{integration.name}</span>
          {integration.connected ? <StatusDot pending={integration.status === "pending"} /> : null}
        </span>
        <span className="text-muted truncate text-xs">
          {integration.status === "pending"
            ? "Sign-in was never completed"
            : integration.connected && integration.hint
              ? `Connected · key ending ${integration.hint}`
              : integration.connected
                ? "Connected"
                : integration.tagline}
        </span>
      </span>

      {/*
        An unfinished sign-in is the one row with something to do, so it
        gets a button rather than a label describing the problem.
      */}
      {integration.status === "pending" ? (
        <button
          type="button"
          onClick={onConnect}
          disabled={busy}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-500 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-3 animate-spin" strokeWidth={2} /> : null}
          Authenticate
        </button>
      ) : null}

      {/*
        A key can be replaced; a finished OAuth grant has nothing to edit,
        so only the apps holding one offer it.
      */}
      {integration.connected &&
      integration.status !== "pending" &&
      integration.authKind !== "oauth" ? (
        <button
          type="button"
          onClick={onConnect}
          disabled={busy}
          title={`Edit ${integration.name}`}
          aria-label={`Edit ${integration.name}`}
          className="text-muted hover:bg-accent hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-50"
        >
          <Pencil className="size-4" strokeWidth={1.75} />
        </button>
      ) : null}

      {integration.connected ? (
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          title={`Disconnect ${integration.name}`}
          aria-label={`Disconnect ${integration.name}`}
          className="text-muted flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          ) : (
            <Trash2 className="size-4" strokeWidth={1.75} />
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={onConnect}
          disabled={busy}
          title={`Connect ${integration.name}`}
          aria-label={`Connect ${integration.name}`}
          className="text-muted hover:bg-accent hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          ) : (
            <Plus className="size-4.5" strokeWidth={2} />
          )}
        </button>
      )}
    </li>
  );
}

/** Where an API key goes. OAuth apps never reach this. */
function KeyDialog({
  integration,
  busy,
  onSubmit,
  onClose,
}: {
  integration: IntegrationState | null;
  busy: boolean;
  onSubmit: (key: string) => void;
  onClose: () => void;
}) {
  const [key, setKey] = useState("");

  return (
    <DialogShell open={integration !== null} onClose={onClose}>
      {integration ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(key);
            setKey("");
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center gap-3">
            <IntegrationIcon id={integration.id} />
            <h2 className="text-sm font-medium">Connect {integration.name}</h2>
          </div>

          <label className="flex flex-col gap-2">
            <span className="text-muted text-xs">
              {integration.keyLabel}
              {integration.keyOptional ? " (optional)" : ""}
            </span>
            <input
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder={integration.keyPlaceholder}
              /* Password managers love a field like this. They should not. */
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              spellCheck={false}
              className="well bg-accent/70 focus:bg-accent border-border rounded-xl border px-3 py-2 text-sm outline-none transition-colors"
            />
          </label>

          {integration.keyOptional ? (
            <p className="text-muted text-xs">
              Works without a key, with fewer tools and tighter limits.
            </p>
          ) : null}

          <a
            href={integration.docs}
            target="_blank"
            rel="noreferrer noopener"
            className="text-muted hover:text-foreground inline-flex items-center gap-1.5 text-xs transition-colors"
          >
            Where to find this <ExternalLink className="size-3" strokeWidth={2} />
          </a>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border-border hover:bg-accent rounded-full border px-4 py-1.5 text-sm transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || (!key.trim() && !integration.keyOptional)}
              className="bg-foreground text-background flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm transition-opacity disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
              Connect
            </button>
          </div>
        </form>
      ) : null}
    </DialogShell>
  );
}

type NeedsClient = {
  integration: IntegrationState;
  detail: { provider: string; redirectUri: string; docs: string; scopes: string[] };
};

/**
 * The one manual step OAuth cannot avoid.
 *
 * Google will not let an app create OAuth clients on a user's behalf, so
 * somebody has to make one and paste its id and secret. The redirect URI is
 * shown here because it has to match exactly what is registered, and a
 * mismatch is the single most common way this fails — with an error only
 * Google sees.
 */
function ClientDialog({
  request,
  onSaved,
  onClose,
}: {
  request: NeedsClient | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function save() {
    if (!request) return;
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/integrations/oauth-client/${request.detail.provider}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: clientId.trim(), clientSecret: clientSecret.trim() }),
    });
    setBusy(false);
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "Those credentials were refused.");
      return;
    }
    setClientId("");
    setClientSecret("");
    onSaved();
  }

  return (
    <DialogShell open={request !== null} onClose={onClose}>
      {request ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center gap-3">
            <IntegrationIcon id={request.integration.id} />
            <h2 className="text-sm font-medium">Connect {request.integration.name}</h2>
          </div>

          <p className="text-muted text-xs">
            Google needs its own OAuth client, which only you can create. Open the setup link below,
            add the redirect URI, and make sure{" "}
            <span className="text-foreground">Use this client for an AI-powered agent</span> is
            ticked — Google rejects MCP calls from clients without it. Then paste the id and secret
            here. You only do this once; it covers every Google app.
          </p>

          <div className="flex flex-col gap-1.5">
            <span className="text-muted text-xs">Redirect URI to register</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(request.detail.redirectUri).then(
                  () => setCopied(true),
                  () => setCopied(false),
                );
              }}
              className="bg-accent/60 hover:bg-accent rounded-lg px-3 py-2 text-left text-[11px] break-all transition-colors"
            >
              {request.detail.redirectUri}
              <span className="text-muted ml-2">{copied ? "copied" : "click to copy"}</span>
            </button>
          </div>

          <label className="flex flex-col gap-2">
            <span className="text-muted text-xs">Client ID</span>
            <input
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              placeholder="…apps.googleusercontent.com"
              autoComplete="off"
              spellCheck={false}
              className="well bg-accent/70 focus:bg-accent border-border rounded-xl border px-3 py-2 text-sm outline-none transition-colors"
            />
          </label>

          <label className="flex flex-col gap-2">
            <span className="text-muted text-xs">Client secret</span>
            <input
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
              type="password"
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              spellCheck={false}
              className="well bg-accent/70 focus:bg-accent border-border rounded-xl border px-3 py-2 text-sm outline-none transition-colors"
            />
          </label>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}

          <a
            href={request.detail.docs}
            target="_blank"
            rel="noreferrer noopener"
            className="text-muted hover:text-foreground inline-flex items-center gap-1.5 text-xs transition-colors"
          >
            Set up the Google client <ExternalLink className="size-3" strokeWidth={2} />
          </a>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border-border hover:bg-accent rounded-full border px-4 py-1.5 text-sm transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !clientId.trim() || !clientSecret.trim()}
              className="bg-foreground text-background flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm transition-opacity disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
              Save and continue
            </button>
          </div>
        </form>
      ) : null}
    </DialogShell>
  );
}

/**
 * One server somebody added by URL.
 *
 * Its address is shown because that is the only thing identifying it — there
 * is no catalog entry behind it to recognise, and two servers from the same
 * company may differ only in their path.
 */
function CustomServerRow({
  server,
  busy,
  onEdit,
  onAuthenticate,
  onRemove,
}: {
  server: CustomServerState;
  busy: boolean;
  onEdit: () => void;
  onAuthenticate: () => void;
  onRemove: () => void;
}) {
  const how =
    server.authKind === "none"
      ? "Open"
      : server.authKind === "oauth"
        ? "OAuth"
        : server.authKind === "apiKey"
          ? `Token ending ${server.hint ?? "—"}`
          : "Custom headers";

  return (
    <li className="group hover:bg-accent/40 flex items-center gap-3 rounded-xl py-2.5 pr-2 pl-2 transition-colors">
      <ServerIcon id={server.id} />

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{server.name}</span>
          <StatusDot pending={server.status === "pending"} />
        </span>
        <span className="text-muted truncate text-xs">{server.url}</span>
      </span>

      <div className="flex shrink-0 items-center gap-2">
        {/*
          An unfinished connection is the one row with something to do, so
          it gets the button rather than a label describing the problem.
          Everything else is working, and the useful offer there is to
          change how it is reached — except an open server, which has no
          configuration to change.
        */}
        {server.status === "pending" ? (
          <button
            type="button"
            onClick={onAuthenticate}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-500 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3 animate-spin" strokeWidth={2} /> : null}
            Authenticate
          </button>
        ) : (
          <>
            <span className="text-muted text-xs">{how}</span>
            {server.authKind === "none" ? null : (
              <button
                type="button"
                onClick={onEdit}
                title={`Edit ${server.name}`}
                aria-label={`Edit ${server.name}`}
                className="text-muted hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-md transition-colors"
              >
                <Pencil className="size-3.5" strokeWidth={1.75} />
              </button>
            )}
          </>
        )}
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          title={`Remove ${server.name}`}
          aria-label={`Remove ${server.name}`}
          className="text-muted hover:bg-accent flex size-7 items-center justify-center rounded-md transition-colors hover:text-red-500 disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          ) : (
            <Trash2 className="size-4" strokeWidth={1.75} />
          )}
        </button>
      </div>
    </li>
  );
}
