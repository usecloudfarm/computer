import { ProviderKeys } from "@/components/provider-keys";
import { SettingsPage } from "@/components/settings-page";
import { listProviders } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function Models() {
  const providers = await listProviders();

  return (
    <SettingsPage
      title="Models"
      description="Keys are sealed before they are stored, and the server never sends one back — you can replace a key or remove it, but not read it again."
    >
      <ProviderKeys providers={providers} />
    </SettingsPage>
  );
}
