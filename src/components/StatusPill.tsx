export default function StatusPill({ status }: { status: string }) {
  const cls = status === "up" ? "pill up" : status === "down" ? "pill down" : "pill paused";
  return <span className={cls}>{status}</span>;
}
