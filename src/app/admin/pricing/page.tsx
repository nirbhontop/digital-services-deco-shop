import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminPageNav } from "@/components/checkout/AdminPageNav";
import { AdminPricingConsole } from "@/components/checkout/AdminPricingConsole";
import { SubHeader } from "@/components/checkout/SubHeader";
import { ADMIN_SESSION_COOKIE, verifyAdminSessionToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pricing console",
  robots: { index: false, follow: false },
};

export default async function AdminPricingPage() {
  const store = await cookies();
  const session = verifyAdminSessionToken(
    store.get(ADMIN_SESSION_COOKIE)?.value,
  );
  if (!session) redirect("/admin/login");

  return (
    <div className="flex min-h-screen flex-col">
      <SubHeader right={<AdminPageNav active="pricing" />} />
      <main className="flex-1 animate-fade-in">
        <AdminPricingConsole username={session.username} />
      </main>
    </div>
  );
}
