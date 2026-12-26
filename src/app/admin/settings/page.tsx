import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminPageNav } from "@/components/checkout/AdminPageNav";
import { AdminSettingsConsole } from "@/components/checkout/AdminSettingsConsole";
import { SubHeader } from "@/components/checkout/SubHeader";
import { ADMIN_SESSION_COOKIE, verifyAdminSessionToken } from "@/lib/auth";
import { getAdminSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shop settings",
  robots: { index: false, follow: false },
};

export default async function AdminSettingsPage() {
  const store = await cookies();
  const session = verifyAdminSessionToken(
    store.get(ADMIN_SESSION_COOKIE)?.value,
  );
  if (!session) redirect("/admin/login");
  const initial = await getAdminSettings();

  return (
    <div className="flex min-h-screen flex-col">
      <SubHeader right={<AdminPageNav active="settings" />} />
      <main className="flex-1 animate-fade-in">
        <AdminSettingsConsole username={session.username} initial={initial} />
      </main>
    </div>
  );
}
