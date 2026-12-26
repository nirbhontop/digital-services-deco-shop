import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

/**
 * Idempotent container bootstrap seed: only runs prisma/seed.ts when the
 * ShopItem table is empty, so restarts never overwrite operator edits.
 */
const prisma = new PrismaClient();

try {
  const count = await prisma.shopItem.count();
  if (count > 0) {
    console.log(`[seed-if-empty] catalogue already has ${count} items; skipping seed.`);
  } else {
    console.log("[seed-if-empty] empty catalogue detected; seeding from prisma/data/collectibles.json...");
    const npx = process.platform === "win32" ? "npx.cmd" : "npx";
    const result = spawnSync(npx, ["tsx", "prisma/seed.ts"], { stdio: "inherit" });
    if (result.status !== 0) {
      console.error(`[seed-if-empty] seed failed with exit code ${result.status}`);
      process.exitCode = result.status ?? 1;
    }
  }
} finally {
  await prisma.$disconnect();
}
