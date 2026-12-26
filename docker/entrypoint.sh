#!/bin/sh
set -eu

echo "[entrypoint] applying Prisma PostgreSQL schema..."
npx prisma db push --schema prisma/schema.postgresql.prisma --skip-generate

if [ "${SEED_ON_BOOT:-true}" = "true" ]; then
  echo "[entrypoint] checking catalogue seed..."
  npx tsx scripts/seed-if-empty.ts
fi

echo "[entrypoint] starting Next.js on 0.0.0.0:${PORT:-3000}..."
exec npx next start -H 0.0.0.0 -p "${PORT:-3000}"
