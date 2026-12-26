import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";

type TxClient = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

const RETRYABLE_PRISMA_CODES = new Set([
  // Write conflict / deadlock (PostgreSQL serialization failure, SQLite busy).
  "P2034",
  // Transaction could not start / expired while waiting for a lock.
  "P2028",
  // Unique constraint race inside an idempotent transaction; caller re-reads.
  "P2002",
]);

function isRetryable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (RETRYABLE_PRISMA_CODES.has(error.code)) return true;
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    return /database is locked|SQLITE_BUSY|write conflict|deadlock/i.test(
      error.message,
    );
  }
  if (error instanceof Error) {
    return /database is locked|SQLITE_BUSY|write conflict|deadlock|Transaction already closed/i.test(
      error.message,
    );
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs an idempotent unit of work and retries it when SQLite/Prisma reports a
 * write conflict. On SQLite a deferred interactive transaction that upgrades to
 * a write while another writer holds the lock fails fast with SQLITE_BUSY, so
 * every payment/fulfillment transaction is prepared to re-read fresh state and
 * try again. Non-retryable errors (including explicit HTTP/domain errors) are
 * rethrown immediately without retrying.
 */
export async function withRetry<T>(
  work: () => Promise<T>,
  options: { attempts?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const maxAttempts = options.attempts ?? 6;
  const baseDelayMs = options.baseDelayMs ?? 20;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === maxAttempts) throw error;
      const backoff = baseDelayMs * 2 ** (attempt - 1);
      await sleep(backoff + Math.floor(Math.random() * baseDelayMs));
    }
  }
  throw lastError;
}

/** Interactive transaction with SQLite-friendly retry on write contention. */
export function runTransaction<T>(
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return withRetry(() =>
    prisma.$transaction((tx) => work(tx), {
      maxWait: 5_000,
      timeout: 15_000,
    }),
  );
}
