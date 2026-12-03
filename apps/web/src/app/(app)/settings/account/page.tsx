import { redirect } from "next/navigation";
import { AccountSettings } from "@/components/account-settings";
import { SettingsPage } from "@/components/settings-page";
import { getUser } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function Account() {
  const user = await getUser();
  // The shell already guards this, so a null here means the session went away
  // between the two reads rather than an unauthenticated visit.
  if (!user) redirect("/sign-in");

  return (
    <SettingsPage title="Account" description="Who you are signed in as.">
      <AccountSettings user={user} />
    </SettingsPage>
  );
}
