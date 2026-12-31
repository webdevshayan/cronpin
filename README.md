# CronPin

**A dead man's switch for cron jobs.** Monitoring usually waits for something to break. CronPin
flips that around: it assumes your job is dead *unless* a ping arrives on schedule. A backup
script that crashes silently, a worker that never gets scheduled, a cron daemon that quietly
stopped — all look identical here: a missed heartbeat, then an alert in your pocket.

Point your job at a ping URL once per run. If the ping never arrives before the window closes,
the monitor flips to **down** and CronPin escalates to Telegram, Discord, Slack or email. The
next ping marks it back **up** and resolves the alert.

```
# the last line of your cron job:
curl -fsS --max-time 10 https://your-cronpin-host/ping/<token>
```

## What it does

- **Ping ingest** — `GET /ping/<token>` records the hit (IP + user agent), marks the monitor up,
  resolves any open alert. No auth on the ping endpoint by design: the 32-hex token in the URL
  *is* the credential. Rate limited to 100 pings/min/token (429 beyond that).
- **Watchdog** — `GET /api/cron/check` (Bearer `CRON_SECRET` or `?secret=`) runs every minute:
  for each non-paused monitor it computes the most recent due time from the cron schedule (UTC),
  and if `now > due + grace_seconds` with no ping in the window, flips the monitor down, creates
  **one alert per down-episode** (no duplicates while the alert stays open) and dispatches to the
  monitor's enabled channels. Channel failures are recorded on the alert row, never thrown.
- **Dashboard** — monitor list with status pills + stat rail, create form with a live
  next-5-runs cron preview, per-monitor detail with the ping URL (copyable, masked), recent
  pings, alert history, 30-day uptime, pause/resume, delete, token regeneration.
- **Public status pages** — `/status/<slug>` shows name, current status, uptime and last ping
  when the monitor opts in. No auth; nothing else is reachable from it.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind v4 · drizzle-orm +
@libsql/client (SQLite locally, Turso in production) · cron-parser · zod · vitest.
Passwords are hashed with `node:crypto` scrypt; sessions are HMAC-signed HttpOnly cookies.

## Quickstart (local)

```bash
npm install
cp .env.example .env        # fill in ADMIN_PASSWORD + SESSION_SECRET at minimum
npm run db:push             # create the SQLite schema (file:local.db by default)
npm run dev                 # http://localhost:3000
```

Set `ADMIN_PASSWORD` — signup is invite-only (no email verification by design; the admin
password is the gate). Leave it unset and signup returns `503 signup disabled` honestly.
Set `SESSION_SECRET` too, or sessions reset on every restart (a warning is logged).

Run the checks:

```bash
npm run type:check          # tsc --noEmit
npm test                    # vitest (schedule math, rate limiter, watchdog loop, auth, IDOR)
npm run build
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes (prod) | `file:local.db` locally, `libsql://…` (Turso) in production. Local dev falls back to `file:local.db`. |
| `ADMIN_PASSWORD` | for signup | Invite code required by `POST /api/auth/signup`. Unset → signup disabled (503). |
| `SESSION_SECRET` | for stable sessions | HMAC key for session cookies. Unset in dev → ephemeral per-boot secret with a logged warning; sessions do not survive restarts. |
| `CRON_SECRET` | for the watchdog | Bearer/query secret for `GET /api/cron/check`. Unset → the endpoint returns 503. |
| `APP_URL` | recommended | Base URL used in alert messages' dashboard links. |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | for Telegram | Account-level config; enable Telegram per monitor. Unset → channel skipped with a reason on the alert row. |
| `RESEND_API_KEY`, `ALERT_EMAIL_FROM`, `ALERT_EMAIL_TO` | for email | Resend email delivery. Unset → channel skipped with a reason on the alert row. |

Slack and Discord need no env vars: save an incoming-webhook URL (Slack) or a webhook URL
(Discord) on the monitor in the dashboard.

## Integrations

- **Telegram** — create a bot with [@BotFather](https://t.me/BotFather), set
  `TELEGRAM_BOT_TOKEN`. Send the bot `/start` from your chat/channel, then read
  `https://api.telegram.org/bot<token>/getUpdates` to find `TELEGRAM_CHAT_ID`.
- **Slack** — create an incoming webhook (Slack → Apps → Incoming Webhooks), paste the
  `https://hooks.slack.com/services/…` URL on the monitor and tick Slack.
- **Discord** — channel settings → Integrations → Webhooks → copy URL, paste it on the monitor.
- **Email** — create an API key on [resend.com](https://resend.com), verify your sender domain,
  then set `RESEND_API_KEY`, `ALERT_EMAIL_FROM` (e.g. `CronPin <alerts@you.com>`) and
  `ALERT_EMAIL_TO`.

## Deploying

Deploy Button (fills the four core env vars on first setup):

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fwebdevshayan%2Fcronpin&env=DATABASE_URL,ADMIN_PASSWORD,SESSION_SECRET,CRON_SECRET)

> After deploying, create a Turso database (`turso db create …`) and point `DATABASE_URL` at it,
> then run `npm run db:push` against the Turso URL to create the schema. `ADMIN_PASSWORD` gates
> signup — pick something strong and treat it as an invite code.

**Vercel cron, honestly:** `vercel.json` declares `*/1 * * * *` for `/api/cron/check`, but the
**Hobby plan only supports daily crons** — the minute schedule is silently downgraded there.
On Hobby, point an external pinger (e.g. [cron-job.org](https://cron-job.org), UptimeRobot, any
1-minute scheduler) at:

```
GET https://your-host/api/cron/check
Authorization: Bearer <CRON_SECRET>      # or: ?secret=<CRON_SECRET>
```

On the **Pro plan** the 1-minute Vercel cron runs natively — no extra setup.

## Security model

- Ping tokens are 32-hex crypto-random; regenerating invalidates the old URL immediately.
- Every dashboard query is scoped by the session user — user A gets 404 for user B's monitors
  (IDOR-safe). Ping URLs stay token-gated and are intentionally not user-scoped.
- Sessions: HttpOnly + SameSite=Lax cookies, HMAC-signed, 30-day TTL, verified in constant time.
- Secrets are never logged; dispatch errors record status codes and truncated bodies only.
- All input passes zod validation; invalid crons are rejected at create/edit time.
- Status pages expose name/status/uptime/last-ping only, are noindex, and unknown/disabled
  slugs are indistinguishable.

## Tests

`npm test` covers: cron + grace math (just-in-time vs late pings, `@hourly`/`*/5 * * * *`,
paused monitors, fixed UTC timestamps across DST transitions), the 100/min/token bucket
(isolation + refill), the full watchdog loop against a temp database (miss → down → alert →
dispatch payload; ping → up → resolved; no duplicate alerts; channel failure recorded, run
continues), signup/login/session-tamper behavior, and cross-user access isolation.
