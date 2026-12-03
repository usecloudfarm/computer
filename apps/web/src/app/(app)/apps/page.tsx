import { IntegrationCatalog } from "@/components/integration-catalog";
import { IntegrationNav } from "@/components/integration-nav";
import { listIntegrations } from "@/lib/api";

// What is connected changes outside this page: an OAuth round trip ends here.
export const dynamic = "force-dynamic";

export default async function Apps() {
  const page = await listIntegrations();

  if (!page) {
    return (
      <section className="panel min-w-0 flex-1 items-center justify-center">
        <p className="text-sm font-medium">Apps could not be loaded.</p>
        <p className="text-muted mt-1 text-sm">The API is not reachable right now.</p>
      </section>
    );
  }

  return (
    <>
      <IntegrationNav integrations={page.integrations} categories={page.categories} />
      <IntegrationCatalog
        integrations={page.integrations}
        categories={page.categories}
        servers={page.servers ?? []}
      />
    </>
  );
}
