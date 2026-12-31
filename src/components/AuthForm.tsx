"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "signup" ? { email, password, admin_password: adminPassword } : { email, password },
        ),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `request failed (${res.status})`);
        return;
      }
      router.push("/monitors");
      router.refresh();
    } catch {
      setError("network error — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col" style={{ maxWidth: 460 }}>
      <label className="field">
        <span className="mono-label">EMAIL</span>
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="field">
        <span className="mono-label">PASSWORD</span>
        <input
          type="password"
          name="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          required
          minLength={mode === "signup" ? 8 : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {mode === "signup" && (
        <label className="field">
          <span className="mono-label">ADMIN PASSWORD (SIGNUP CODE)</span>
          <input
            type="password"
            name="admin_password"
            autoComplete="off"
            required
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
          />
          <span className="footnote">
            Signup is invite-only: this must match the ADMIN_PASSWORD env var of the deployment.
          </span>
        </label>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="mt-4">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "…" : mode === "signup" ? "Create account" : "Log in"}
        </button>
      </div>
    </form>
  );
}
