import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { BRAND } from "@/lib/brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const startedAt = Date.now();

/**
 * GET /api/health
 * Unauthenticated liveness/readiness probe for Caddy, Cloudflare Tunnel,
 * Docker healthchecks and scripts/verify-stack.ps1. Checks the database with a
 * trivial query; returns 503 when the DB is unreachable.
 */
export async function GET(): Promise<Response> {
  const timestamp = new Date().toISOString();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "ok",
        service: BRAND.name,
        database: "ok",
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        timestamp,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[api/health] database check failed", error);
    return NextResponse.json(
      {
        status: "error",
        service: BRAND.name,
        database: "unreachable",
        timestamp,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
