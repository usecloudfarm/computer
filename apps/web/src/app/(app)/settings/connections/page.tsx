import { SettingsPage } from "@/components/settings-page";
import { listConnections } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function Connections() {
  const connections = await listConnections();

  return (
    <SettingsPage
      title="Connected accounts"
      description="Apps and MCP servers an agent can act through."
    >
      {connections.length === 0 ? (
        <div className="border-border rounded-2xl border border-dashed p-8 text-center">
          <p className="text-sm">Nothing connected</p>
          <p className="text-muted mt-1 text-sm">
            There is nothing to connect to yet. The list appears here once apps and MCP servers can
            be added.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {connections.map((connection) => (
            <li key={connection.id} className="border-border rounded-2xl border p-4 text-sm">
              {connection.label}
            </li>
          ))}
        </ul>
      )}
    </SettingsPage>
  );
}
