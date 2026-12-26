import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/checkout/AdminLoginForm";
import { SubHeader } from "@/components/checkout/SubHeader";
import { ADMIN_SESSION_COOKIE, verifyAdminSessionToken } from "@/lib/auth";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operator sign-in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  const store = await cookies();
  const session = verifyAdminSessionToken(
    store.get(ADMIN_SESSION_COOKIE)?.value,
  );
  if (session) redirect("/admin/orders");

  return (
    <div className="flex min-h-screen flex-col">
      <SubHeader />
      <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-[420px] animate-fade-in">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#c4b5fd]">
            {BRAND.name} · Back office
          </p>
          <h1 className="mt-2 text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-white sm:text-[32px]">
            Fulfillment, quietly handled.
          </h1>
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
            Sign in to review paid LTC orders, paste delivery links or codes,
            and send receipts. The public collectible catalogue stays read-only.
          </p>
          <AdminLoginForm />
        </div>
      </main>
    </div>
  );
}
