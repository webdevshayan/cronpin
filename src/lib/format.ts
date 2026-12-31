/**
 * Small presentation helpers shared by server components.
 */

export function relTime(date: Date | null, now: Date = new Date()): string {
  if (!date) return "never";
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 0) return "just now";
  const s = Math.floor(diffMs / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return date.toISOString().slice(0, 10);
}

export function fmtUtc(date: Date | null): string {
  if (!date) return "—";
  return `${date.toISOString().slice(0, 16).replace("T", " ")}Z`;
}

export function statusLabel(status: string): string {
  return status.toUpperCase();
}
