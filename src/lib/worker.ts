import type { Prisma } from "@prisma/client";
import { encryptDeliveryPayload } from "./crypto";
import { HttpError } from "./http-error";
import { sendDeliveryNotification } from "./notifications";
import { prisma } from "./prisma";
import { toAdminOrderDetail } from "./serializers";
import { runTransaction } from "./tx";

// Worker fleet coordination for the MEmu/uiautomator2 fulfillment worker.

const FULFILLABLE_STATUSES = ["pending_fulfillment", "paid"] as const;

export function workerLeaseSeconds(): number {
  const raw = Number(process.env.WORKER_LEASE_SECONDS?.trim());
  if (Number.isFinite(raw)) return Math.min(600, Math.max(15, Math.floor(raw)));
  return 90;
}

export function workerHeartbeatStaleSeconds(): number {
  const raw = Number(process.env.WORKER_HEARTBEAT_STALE_SECONDS?.trim());
  if (Number.isFinite(raw) && raw >= 5) return Math.min(3600, Math.floor(raw));
  return 60;
}

export type WorkerStatusValue = "idle" | "busy" | "held" | "paused" | "error" | "starting";

export interface WorkerHeartbeatInput {
  workerId: string;
  instanceName?: string;
  status: WorkerStatusValue;
  currentOrderId?: string | null;
  memuAddr?: string;
  adbConnected?: boolean;
  memuVmState?: string;
  version?: string;
  meta?: Record<string, unknown>;
  claim?: boolean;
  skipOrderIds?: string[];
}

export interface WorkerLeaseDTO {
  orderId: string;
  orderNumber: string;
  status: string;
  skuId: string;
  itemName: string;
  itemCategory: string;
  expiresAt: string;
}

type LeaseWithOrder = Prisma.OrderLeaseGetPayload<{
  include: { order: { include: { item: true } } };
}>;

function toLeaseDTO(lease: LeaseWithOrder): WorkerLeaseDTO {
  return {
    orderId: lease.orderId,
    orderNumber: lease.order.orderNumber,
    status: lease.order.status,
    skuId: lease.order.itemSku,
    itemName: lease.order.item.name,
    itemCategory: lease.order.item.category,
    expiresAt: lease.leasedUntil.toISOString(),
  };
}

const LEASE_INCLUDE = {
  order: { include: { item: true } },
} satisfies Prisma.OrderLeaseInclude;

function serializeHeartbeat(row: {
  workerId: string;
  instanceName: string | null;
  status: string;
  currentOrderId: string | null;
  memuAddr: string | null;
  adbConnected: boolean;
  memuVmState: string | null;
  version: string | null;
  meta: string | null;
  startedAt: Date | null;
  lastSeenAt: Date;
}) {
  const ageSeconds = Math.max(0, Math.round((Date.now() - row.lastSeenAt.getTime()) / 1000));
  let meta: unknown = null;
  if (row.meta) {
    try {
      meta = JSON.parse(row.meta);
    } catch {
      meta = row.meta;
    }
  }
  return {
    workerId: row.workerId,
    instanceName: row.instanceName,
    status: row.status,
    currentOrderId: row.currentOrderId,
    memuAddr: row.memuAddr,
    adbConnected: row.adbConnected,
    memuVmState: row.memuVmState,
    version: row.version,
    meta,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    lastSeenAt: row.lastSeenAt.toISOString(),
    ageSeconds,
    online: ageSeconds <= workerHeartbeatStaleSeconds(),
  };
}

function cleanMeta(meta: Record<string, unknown> | undefined): string | null {
  if (!meta) return null;
  try {
    const encoded = JSON.stringify(meta);
    return encoded.length <= 4000 ? encoded : JSON.stringify({ truncated: encoded.slice(0, 3900) });
  } catch {
    return null;
  }
}

function orderLookup(rawId: string): Prisma.OrderWhereInput {
  return {
    OR: [
      { id: rawId },
      { orderNumber: rawId },
      { orderNumber: rawId.toUpperCase() },
    ],
  };
}

export async function heartbeatWorker(input: WorkerHeartbeatInput) {
  const now = new Date();
  const leaseMs = workerLeaseSeconds() * 1000;
  const leaseUntil = new Date(now.getTime() + leaseMs);

  return runTransaction(async (tx) => {
    // Expired leases are reclaimable; drop them before claiming.
    await tx.orderLease.deleteMany({ where: { leasedUntil: { lt: now } } });

    await tx.workerHeartbeat.upsert({
      where: { workerId: input.workerId },
      create: {
        workerId: input.workerId,
        instanceName: input.instanceName ?? null,
        status: input.status,
        currentOrderId: input.currentOrderId ?? null,
        memuAddr: input.memuAddr ?? null,
        adbConnected: input.adbConnected ?? false,
        memuVmState: input.memuVmState ?? null,
        version: input.version ?? null,
        meta: cleanMeta(input.meta),
        startedAt: now,
        lastSeenAt: now,
      },
      update: {
        instanceName: input.instanceName ?? null,
        status: input.status,
        currentOrderId: input.currentOrderId ?? null,
        memuAddr: input.memuAddr ?? null,
        adbConnected: input.adbConnected ?? false,
        memuVmState: input.memuVmState ?? null,
        version: input.version ?? null,
        meta: cleanMeta(input.meta),
        lastSeenAt: now,
      },
    });

    let leaseRow: LeaseWithOrder | null = null;

    if (input.currentOrderId) {
      const existing = await tx.orderLease.findUnique({
        where: { orderId: input.currentOrderId },
        include: LEASE_INCLUDE,
      });
      if (existing && existing.workerId === input.workerId) {
        leaseRow = await tx.orderLease.update({
          where: { orderId: existing.orderId },
          data: { leasedUntil: leaseUntil },
          include: LEASE_INCLUDE,
        });
      } else if (!existing) {
        const order = await tx.order.findFirst({
          where: {
            AND: [
              orderLookup(input.currentOrderId),
              { status: { in: [...FULFILLABLE_STATUSES] } },
            ],
          },
          select: { id: true },
        });
        if (order) {
          try {
            leaseRow = await tx.orderLease.create({
              data: {
                orderId: order.id,
                workerId: input.workerId,
                leasedUntil: leaseUntil,
              },
              include: LEASE_INCLUDE,
            });
          } catch {
            leaseRow = null;
          }
        }
      }
    } else if (input.claim && input.status === "idle") {
      // A local worker cooldown keeps recently held orders out of the claim
      // query, unless an operator requeued one from /admin/orders after fixing
      // the emulator/selectors (the retry log is newer than the hold log).
      let skipIds = input.skipOrderIds ?? [];
      if (skipIds.length > 0) {
        const skipLogs = await tx.fulfillmentLog.findMany({
          where: {
            orderId: { in: skipIds },
            action: { in: ["worker_hold", "fulfillment_retry_requested"] },
          },
          orderBy: { createdAt: "desc" },
          select: { orderId: true, action: true },
        });
        const latestAction = new Map<string, string>();
        for (const log of skipLogs) {
          if (!latestAction.has(log.orderId)) {
            latestAction.set(log.orderId, log.action);
          }
        }
        skipIds = skipIds.filter(
          (orderId) => latestAction.get(orderId) !== "fulfillment_retry_requested",
        );
      }
      const next = await tx.order.findFirst({
        where: {
          status: { in: [...FULFILLABLE_STATUSES] },
          lease: { is: null },
          id: { notIn: skipIds.length > 0 ? skipIds : undefined },
        },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (next) {
        try {
          leaseRow = await tx.orderLease.create({
            data: {
              orderId: next.id,
              workerId: input.workerId,
              leasedUntil: leaseUntil,
            },
            include: LEASE_INCLUDE,
          });
          await tx.workerHeartbeat.update({
            where: { workerId: input.workerId },
            data: { currentOrderId: next.id, status: "busy" },
          });
        } catch {
          leaseRow = null;
        }
      }
    }

    const [heartbeat, pendingFulfillment] = await Promise.all([
      tx.workerHeartbeat.findUniqueOrThrow({ where: { workerId: input.workerId } }),
      tx.order.count({ where: { status: "pending_fulfillment" } }),
    ]);

    return {
      heartbeat: serializeHeartbeat(heartbeat),
      lease: leaseRow ? toLeaseDTO(leaseRow) : null,
      leaseSeconds: workerLeaseSeconds(),
      pendingFulfillment,
      serverTime: now.toISOString(),
    };
  });
}

export interface WorkerDeliverInput {
  workerId: string;
  orderId: string;
  deliveryPayload: string;
  note?: string;
}

export async function deliverWorkerOrder(input: WorkerDeliverInput) {
  const updated = await runTransaction(async (tx) => {
    const now = new Date();
    const order = await tx.order.findFirst({
      where: orderLookup(input.orderId),
      include: { lease: true },
    });
    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (order.status === "delivered") {
      throw new HttpError(409, "ORDER_ALREADY_DELIVERED", "Order is already marked delivered.");
    }
    if (order.status !== "pending_fulfillment" && order.status !== "paid") {
      throw new HttpError(
        409,
        "ORDER_NOT_FULFILLABLE",
        `Orders in status "${order.status}" cannot be delivered yet. Payment must be confirmed first.`,
      );
    }
    if (
      !order.lease ||
      order.lease.workerId !== input.workerId ||
      order.lease.leasedUntil.getTime() <= now.getTime()
    ) {
      throw new HttpError(
        409,
        "LEASE_REQUIRED",
        "Worker does not hold an active lease for this order.",
      );
    }

    const encrypted = encryptDeliveryPayload(input.deliveryPayload);
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: "delivered",
        deliveredAt: now,
        deliveryPayload: encrypted,
      },
    });
    await tx.orderLease.delete({ where: { orderId: order.id } });
    await tx.fulfillmentLog.create({
      data: {
        orderId: order.id,
        action: "worker_delivery",
        actor: `worker:${input.workerId}`,
        note: input.note?.trim() || "Gift delivery supplied by worker.",
      },
    });
    await tx.workerHeartbeat.updateMany({
      where: { workerId: input.workerId },
      data: { status: "idle", currentOrderId: null, lastSeenAt: now },
    });

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        item: true,
        logs: { orderBy: { createdAt: "asc" } },
      },
    });
  });

  await sendDeliveryNotification(updated.id, input.deliveryPayload);
  return toAdminOrderDetail(updated);
}

export interface WorkerHoldInput {
  workerId: string;
  orderId: string;
  reason: string;
  screenshotPath?: string;
}

export async function holdWorkerOrder(input: WorkerHoldInput) {
  const updated = await runTransaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: orderLookup(input.orderId),
      include: { lease: true },
    });
    if (!order) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    if (order.status === "delivered") {
      throw new HttpError(409, "ORDER_ALREADY_DELIVERED", "Order is already delivered.");
    }
    if (!order.lease || order.lease.workerId !== input.workerId) {
      throw new HttpError(
        409,
        "LEASE_REQUIRED",
        "Worker does not hold a lease for this order.",
      );
    }

    const now = new Date();
    await tx.orderLease.delete({ where: { orderId: order.id } });
    const screenshot = input.screenshotPath?.trim();
    const logNote = `${input.reason}${screenshot ? ` (screenshot: ${screenshot})` : ""}`;
    const note = `[worker:${input.workerId}] ${input.reason}`.slice(0, 1000);

    await tx.order.update({
      where: { id: order.id },
      data: { operatorNote: note },
    });
    await tx.fulfillmentLog.create({
      data: {
        orderId: order.id,
        action: "worker_hold",
        actor: `worker:${input.workerId}`,
        note: logNote,
      },
    });
    await tx.workerHeartbeat.updateMany({
      where: { workerId: input.workerId },
      data: { status: "held", currentOrderId: null, lastSeenAt: now },
    });

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        item: true,
        logs: { orderBy: { createdAt: "asc" } },
      },
    });
  });

  return toAdminOrderDetail(updated);
}

export async function getWorkerStatus() {
  const now = new Date();
  const [workers, leases, pendingFulfillment] = await Promise.all([
    prisma.workerHeartbeat.findMany({ orderBy: { lastSeenAt: "desc" }, take: 50 }),
    prisma.orderLease.findMany({
      where: { leasedUntil: { gt: now } },
      include: LEASE_INCLUDE,
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.order.count({ where: { status: "pending_fulfillment" } }),
  ]);
  return {
    workers: workers.map(serializeHeartbeat),
    leases: leases.map(toLeaseDTO),
    pendingFulfillment,
    leaseSeconds: workerLeaseSeconds(),
    staleAfterSeconds: workerHeartbeatStaleSeconds(),
    serverTime: now.toISOString(),
  };
}
