import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrderTracker } from "@/components/checkout/OrderTracker";
import { SubHeader } from "@/components/checkout/SubHeader";
import { expireStaleOrders } from "@/lib/orders";
import { maybeRunLiveWatcher } from "@/lib/payment/live-watcher";
import { prisma } from "@/lib/prisma";
import { toPublicOrderDTO } from "@/lib/serializers";
import { orderIdParamsSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const raw = await params;
  const parsed = orderIdParamsSchema.safeParse({ id: raw.id });
  if (!parsed.success) return { title: "Order not found" };
  const order = await prisma.order.findUnique({
    where: { id: parsed.data.id },
    select: { orderNumber: true },
  });
  return {
    title: order ? `Order ${order.orderNumber}` : "Order not found",
    robots: { index: false, follow: false },
  };
}

export default async function OrderPage({ params }: PageProps) {
  const raw = await params;
  const parsed = orderIdParamsSchema.safeParse({ id: raw.id });
  if (!parsed.success) notFound();

  await expireStaleOrders();
  let order = await prisma.order.findUnique({
    where: { id: parsed.data.id },
    include: { item: true },
  });
  if (!order) notFound();
  if (
    order.paymentMode === "live" &&
    (order.status === "pending_payment" ||
      order.status === "confirming" ||
      order.status === "expired")
  ) {
    await maybeRunLiveWatcher();
    order = await prisma.order.findUnique({
      where: { id: order.id },
      include: { item: true },
    });
    if (!order) notFound();
  }

  return (
    <div className="flex min-h-screen flex-col">
      <SubHeader />
      <main className="flex-1 animate-fade-in">
        <OrderTracker initialOrder={toPublicOrderDTO(order)} />
      </main>
      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto max-w-[1120px] px-4 py-5 text-[12px] text-subtle sm:px-6">
          Order pages are private and unguessable — anyone with this link can
          view the payment status and, once delivered, the delivery payload.
          Not affiliated with Discord Inc.
        </div>
      </footer>
    </div>
  );
}
