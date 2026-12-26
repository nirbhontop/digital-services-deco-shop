/**
 * Human-friendly relative timestamp. If `referenceIso` is supplied the
 * result is deterministic for SSR and client hydration (pass the snapshot's
 * generatedAt timestamp).
 */
export function formatRelativeTime(
  iso: string,
  referenceIso?: string,
): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return "recently";

  const reference = referenceIso ? new Date(referenceIso).getTime() : Date.now();
  const safeReference = Number.isNaN(reference) ? Date.now() : reference;
  const diff = Math.max(0, safeReference - target);

  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;

  return `${Math.floor(months / 12)}y ago`;
}

const CALENDAR_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatCalendarDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : CALENDAR_FORMATTER.format(date);
}
