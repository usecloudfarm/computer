"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock, Plus, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { DialogShell } from "@/components/dialogs";
import type { CustomServerState } from "@/lib/api";

/**
 * Adding an MCP server by its URL.
 *
 * The dialog asks the server before it asks the person. Paste a URL and it
 * runs one unauthenticated handshake: a server that answers is open, and
 * there is nothing more to fill in — so the auth picker only appears when
 * the server actually wants credentials. Guessing wrong in the other
 * direction is the expensive one, because it sends somebody looking for a
 * token that was never needed.
 *
 * The three ways in are the three that exist in practice: let the server run
 * its own consent flow, send a bearer token, or send headers of your own
 * choosing for the servers that want something else.
 */

type AuthKind = "oauth" | "apiKey" | "headers";

type Probe =
  | { reachable: true; needsAuth: false; name: string; tools: number }
  | { reachable: true; needsAuth: true; name: string | null; oauth: boolean }
  | { reachable: false; error: string };

type Header = { name: string; value: string };

/** Long enough that it does not fire on every keystroke of a pasted URL. */
const SETTLE = 600;

export function ConnectAppDialog({
  open,
  server,
  onClose,
}: {
  open: boolean;
  /**
   * The server being edited, if this is an edit.
   *
   * The same dialog either way: the fields are the fields, and a second
   * component that drew them slightly differently would drift. The URL is
   * fixed while editing, because changing it does not edit this server —
   * it makes a different one.
   */
  server?: CustomServerState | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [checking, setChecking] = useState(false);
  const [kind, setKind] = useState<AuthKind>("oauth");
  const [token, setToken] = useState("");
  const [headers, setHeaders] = useState<Header[]>([{ name: "", value: "" }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A dialog that reopens should not still be showing the last attempt.
  useEffect(() => {
    if (!open) return;
    setUrl(server?.url ?? "");
    setProbe(null);
    setChecking(false);
    // Editing starts on the method already in use; adding starts on OAuth,
    // and the probe moves it if the server says otherwise.
    setKind(server && server.authKind !== "none" ? server.authKind : "oauth");
    setToken("");
    setHeaders([{ name: "", value: "" }]);
    setBusy(false);
    setError(null);
  }, [open, server]);

  /*
   * The check runs as they finish typing, not on a button.
   *
   * Asking somebody to paste a URL and then press "test" is asking them to
   * do something the page can do for itself. The request is aborted when
   * the URL changes again, so a slow server cannot land its answer on top
   * of a newer one.
   */
  const latest = useRef(0);
  useEffect(() => {
    const trimmed = url.trim();
    setProbe(null);
    setError(null);
    if (!trimmed.startsWith("https://") || trimmed.length < 12) {
      setChecking(false);
      return;
    }

    const attempt = ++latest.current;
    const controller = new AbortController();
    setChecking(true);

    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/integrations/custom/probe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: trimmed }),
          signal: controller.signal,
        });
        const body = (await response.json()) as Probe;
        if (attempt !== latest.current) return;
        setProbe(body);
        // A server that answered tells us which way in it wants.
        if (body.reachable && body.needsAuth) setKind(body.oauth ? "oauth" : "apiKey");
      } catch (failure) {
        // An abort is this check being replaced by a newer one, not news.
        if (controller.signal.aborted || attempt !== latest.current) return;
        setProbe({
          reachable: false,
          // The real reason, not a stock sentence: when this goes wrong it
          // is usually the API restarting or a typo in the host, and those
          // read very differently.
          error: failure instanceof Error ? failure.message : "Could not reach that server.",
        });
      } finally {
        if (attempt === latest.current) setChecking(false);
      }
    }, SETTLE);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url]);

  const isOpenServer = probe?.reachable === true && probe.needsAuth === false;
  const needsAuth = probe?.reachable === true && probe.needsAuth === true;
  const canSave = probe?.reachable === true && !checking && !busy;

  async function save() {
    if (!probe?.reachable) return;
    setBusy(true);
    setError(null);

    const body = {
      url: url.trim(),
      name: probe.name ?? undefined,
      authKind: isOpenServer ? "none" : kind,
      ...(kind === "apiKey" && !isOpenServer ? { token } : {}),
      ...(kind === "headers" && !isOpenServer
        ? {
            headers: Object.fromEntries(
              headers.filter((one) => one.name.trim()).map((one) => [one.name.trim(), one.value]),
            ),
          }
        : {}),
    };

    const response = await fetch("/api/integrations/custom", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = (await response.json().catch(() => null)) as {
      authUrl?: string;
      error?: string;
    } | null;
    setBusy(false);

    if (!response.ok) {
      setError(result?.error ?? `The server answered ${response.status}.`);
      return;
    }

    // OAuth: the server owns the next step, so hand the browser over.
    if (result?.authUrl) {
      window.location.href = result.authUrl;
      return;
    }

    onClose();
    router.refresh();
  }

  return (
    <DialogShell open={open} onClose={onClose}>
      <header>
        <h2 className="text-sm font-medium">{server ? "Edit app" : "Connect an app"}</h2>
        <p className="text-muted mt-1 text-xs">
          {server
            ? "Change how this server is reached. Its address cannot be changed — add it again to point somewhere else."
            : "Paste the address of an MCP server. Its tools become available to your agents."}
        </p>
      </header>

      <div className="mt-4 flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs">Server URL</span>
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://mcp.example.com/mcp"
            spellCheck={false}
            autoFocus={!server}
            readOnly={Boolean(server)}
            className={`well bg-accent/70 focus:bg-accent border-border placeholder:text-muted w-full rounded-lg border px-3 py-2 text-sm outline-none ${
              server ? "text-muted" : ""
            }`}
          />
          <Status checking={checking} probe={probe} />
        </label>

        {needsAuth ? (
          <div className="flex flex-col gap-3">
            <Tabs value={kind} onChange={setKind} />

            {kind === "oauth" ? (
              <p className="text-muted text-xs">
                Saving opens this server’s sign-in page. Nothing to fill in here.
              </p>
            ) : null}

            {kind === "apiKey" ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs">Token</span>
                <input
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  type="password"
                  autoComplete="new-password"
                  data-1p-ignore
                  data-lpignore="true"
                  spellCheck={false}
                  placeholder="Paste the token"
                  className="well bg-accent/70 focus:bg-accent border-border placeholder:text-muted w-full rounded-lg border px-3 py-2 text-sm outline-none"
                />
                <span className="text-muted text-xs">
                  Sent as an <span className="text-foreground">Authorization: Bearer</span> header.
                  Stored sealed.
                </span>
              </label>
            ) : null}

            {kind === "headers" ? <HeaderRows headers={headers} onChange={setHeaders} /> : null}
          </div>
        ) : null}

        {error ? <p className="text-xs text-red-500">{error}</p> : null}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="border-border hover:bg-accent shrink-0 rounded-full border px-4 py-2 text-xs font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!canSave}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" strokeWidth={2} /> : null}
            {needsAuth && kind === "oauth"
              ? "Continue to sign in"
              : server
                ? "Save changes"
                : "Save"}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

/** What the server said about itself, in one line under the field. */
function Status({ checking, probe }: { checking: boolean; probe: Probe | null }) {
  if (checking) {
    return (
      <span className="text-muted flex items-center gap-1.5 text-xs">
        <Loader2 className="size-3.5 animate-spin" strokeWidth={2} />
        Checking the server…
      </span>
    );
  }
  if (!probe) return null;

  if (!probe.reachable) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-red-500">
        <TriangleAlert className="size-3.5" strokeWidth={2} />
        {probe.error}
      </span>
    );
  }
  if (!probe.needsAuth) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-emerald-500">
        <ShieldCheck className="size-3.5" strokeWidth={2} />
        {probe.name} is open — {probe.tools} {probe.tools === 1 ? "tool" : "tools"}, no sign-in
        needed.
      </span>
    );
  }
  return (
    <span className="text-muted flex items-center gap-1.5 text-xs">
      <Lock className="size-3.5" strokeWidth={2} />
      Authentication required.
    </span>
  );
}

const TABS: { id: AuthKind; label: string }[] = [
  { id: "oauth", label: "OAuth" },
  { id: "apiKey", label: "API key" },
  { id: "headers", label: "Custom" },
];

/**
 * `p-1` rather than `p-0.5`: two pixels of track around the thumb is too
 * thin a ring to read as a track at all, and the eye takes the selected tab
 * for something sitting slightly wrong rather than something nested.
 */
/**
 * `p-1` rather than `p-0.5`: two pixels of track around the thumb is too
 * thin a ring to read as a track at all, and the eye takes the selected tab
 * for something sitting slightly wrong rather than something nested.
 */
function Tabs({ value, onChange }: { value: AuthKind; onChange: (kind: AuthKind) => void }) {
  return (
    <div role="tablist" className="segment-track well flex gap-0.5 rounded-full p-1">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={`flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            value === tab.id
              ? "segment-thumb raised text-foreground"
              : "text-muted hover:text-foreground"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function HeaderRows({
  headers,
  onChange,
}: {
  headers: Header[];
  onChange: (headers: Header[]) => void;
}) {
  const set = (index: number, patch: Partial<Header>) =>
    onChange(headers.map((one, at) => (at === index ? { ...one, ...patch } : one)));

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs">Headers</span>
      {headers.map((header, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            value={header.name}
            onChange={(event) => set(index, { name: event.target.value })}
            placeholder="X-Api-Key"
            spellCheck={false}
            className="well bg-accent/70 focus:bg-accent border-border placeholder:text-muted w-2/5 min-w-0 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          />
          <input
            value={header.value}
            onChange={(event) => set(index, { value: event.target.value })}
            placeholder="value"
            spellCheck={false}
            className="well bg-accent/70 focus:bg-accent border-border placeholder:text-muted min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => onChange(headers.filter((_, at) => at !== index))}
            disabled={headers.length === 1}
            aria-label="Remove header"
            className="text-muted hover:bg-accent hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-30"
          >
            <Trash2 className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...headers, { name: "", value: "" }])}
        className="text-muted hover:text-foreground flex items-center gap-1.5 self-start text-xs transition-colors"
      >
        <Plus className="size-3.5" strokeWidth={2} />
        Add header
      </button>
    </div>
  );
}

/**
 * The catalog's call to action.
 *
 * `h-8.5` is the search field's height, stated rather than arrived at: the
 * two sit side by side in the same bar, and matching them through padding
 * alone fails because only one of them has a border.
 */
export function ConnectAppButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8.5 shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-500"
    >
      <Plus className="size-3.5" strokeWidth={2.5} />
      Connect App
    </button>
  );
}
