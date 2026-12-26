/**
 * Next.js instrumentation hook: boots the embedded background worker once per
 * Node server process (production `next start` / dev). It expires stale LTC
 * quotes, recovers paid orders and watches the live Litecoin wallet for
 * incoming payments so live checkout works without a separate worker process.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.npm_lifecycle_event === "build") return;
  if (process.env.EMBEDDED_WORKER?.trim().toLowerCase() === "false") return;

  try {
    const { startEmbeddedWorker } = await import("./lib/background-runtime");
    startEmbeddedWorker();
  } catch (error) {
    console.error(
      "[instrumentation] could not start the embedded worker:",
      error instanceof Error ? error.message : error,
    );
  }
}
