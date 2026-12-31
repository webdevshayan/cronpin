import Link from "next/link";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

export const dynamic = "force-dynamic";

const features = [
  {
    label: "PING URL",
    body: "Every monitor gets a 32-hex ping URL. Curl it at the end of your cron job — no SDK, no agent, one line.",
  },
  {
    label: "GRACE WINDOWS",
    body: "Schedules are real cron expressions, evaluated in UTC. A grace window absorbs the job that runs a minute late.",
  },
  {
    label: "ESCALATION",
    body: "A missed window flips the monitor to down and fans out to Telegram, Discord, Slack and email — the channels you enabled.",
  },
  {
    label: "STATUS PAGES",
    body: "Publish a public status page per monitor — current state, uptime, last ping. No auth, no internals exposed.",
  },
];

export default async function LandingPage() {
  let session: { uid: number } | null = null;
  try {
    const cookieStore = await cookies();
    session = verifySession(cookieStore.get(SESSION_COOKIE)?.value);
  } catch {
    session = null;
  }

  return (
    <>
      <section className="hero">
        <p className="mono-label">DEAD MAN&apos;S SWITCH · CRON MONITORING</p>
        <h1 className="display">
          Silence is the <em>signal</em>.
        </h1>
        <p className="tagline">
          Monitoring usually waits for something to go wrong. CronPin flips that: it assumes your
          cron job is dead unless a ping arrives on schedule. A backup script that crashes silently,
          a worker that never gets scheduled, a cron daemon that stopped — all of them look the same
          here: a missed heartbeat, then an alert in your pocket.
        </p>
        <div className="cta-row">
          {session ? (
            <Link className="btn" href="/monitors">
              Open your monitors
            </Link>
          ) : (
            <>
              <Link className="btn" href="/signup">
                Create an account
              </Link>
              <Link className="btn ghost" href="/login">
                Log in
              </Link>
            </>
          )}
        </div>
        <p className="footnote">
          END OF YOUR CRON JOB: curl -fsS --max-time 10 https://your-cronpin.host/ping/&lt;token&gt;
        </p>
      </section>

      <div className="card">
        <span className="section-label">HOW IT WORKS</span>
        <div className="grid gap-6 sm:grid-cols-2">
          {features.map((f) => (
            <div key={f.label}>
              <span className="mono-label">{f.label}</span>
              <p style={{ margin: "6px 0 0", fontSize: 14.5 }}>{f.body}</p>
            </div>
          ))}
        </div>
        <p className="footnote">
          THE CONTRACT — if the expected ping does not arrive before the window closes, the monitor
          goes down and the alert goes out. The next ping marks it up again and resolves the alert.
        </p>
      </div>

      <div className="card">
        <span className="section-label">THE 30-SECOND SETUP</span>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 15 }}>
          <li style={{ marginBottom: 8 }}>Create a monitor with your job&apos;s cron schedule.</li>
          <li style={{ marginBottom: 8 }}>Append one curl line to the end of the job.</li>
          <li>Enable alert channels. Go on with your life — CronPin wakes you when silence happens.</li>
        </ol>
      </div>
    </>
  );
}
