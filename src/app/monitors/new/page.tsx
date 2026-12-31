import { requireUser } from "@/lib/session-page";
import MonitorForm from "@/components/MonitorForm";

export const dynamic = "force-dynamic";

export default async function NewMonitorPage() {
  await requireUser();

  return (
    <>
      <p className="mono-label">NEW MONITOR</p>
      <h1 className="display" style={{ fontSize: "clamp(2.6rem, 7vw, 4.4rem)" }}>
        Watch a job
      </h1>
      <p className="tagline">
        Give it the cron schedule your job already runs on. CronPin computes the expected windows
        in UTC and waits for the ping. The preview below is the exact parser the watchdog uses.
      </p>
      <div className="card">
        <MonitorForm mode="create" />
        <p className="footnote">
          AFTER CREATING: COPY THE PING URL AND FIRE ONE PING — A MONITOR THAT HAS NEVER PINGED IS
          TREATED AS MISSED ONCE ITS FIRST WINDOW PASSES. THAT IS THE DEAD MAN&apos;S SWITCH CONTRACT.
        </p>
      </div>
    </>
  );
}
