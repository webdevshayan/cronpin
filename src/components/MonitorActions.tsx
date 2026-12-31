"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Pause/resume, regenerate token, delete. All go through the ownership-scoped
 * API; a wrong id from another user simply 404s here.
 */
export default function MonitorActions({
  monitorId,
  status,
}: {
  monitorId: number;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(action: string, fn: () => Promise<Response>) {
    setBusy(action);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? `request failed (${res.status})`);
        return;
      }
      router.refresh();
    } catch {
      setError("network error — try again");
    } finally {
      setBusy(null);
    }
  }

  const paused = status === "paused";

  return (
    <div className="flex flex-wrap items-center gap-2" style={{ marginTop: 14 }}>
      <button
        className="mini-btn"
        disabled={busy !== null}
        onClick={() =>
          call("status", () =>
            fetch(`/api/monitors/${monitorId}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ status: paused ? "up" : "paused" }),
            }),
          )
        }
      >
        {busy === "status" ? "…" : paused ? "Resume monitoring" : "Pause monitoring"}
      </button>

      <button
        className="mini-btn"
        disabled={busy !== null}
        onClick={() =>
          call("regen", () => fetch(`/api/monitors/${monitorId}/regenerate`, { method: "POST" }))
        }
      >
        {busy === "regen" ? "…" : "Regenerate ping token"}
      </button>

      <button
        className="mini-btn danger"
        disabled={busy !== null}
        onClick={() => {
          if (!window.confirm("Delete this monitor? Pings and alerts go with it.")) return;
          void call("delete", async () => {
            const res = await fetch(`/api/monitors/${monitorId}`, { method: "DELETE" });
            if (res.ok) router.push("/monitors");
            return res;
          });
        }}
      >
        {busy === "delete" ? "…" : "Delete monitor"}
      </button>

      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
