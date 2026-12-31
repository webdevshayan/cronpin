import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * CronPin data model.
 *
 * Timestamps are stored as epoch milliseconds (`timestamp_ms` mode) so they
 * round-trip as JS `Date` objects through drizzle on libsql.
 */

export type MonitorStatus = "up" | "down" | "paused";

/** Per-monitor alert channel toggles + per-monitor Discord webhook. */
export type AlertChannels = {
  telegram?: boolean;
  slack?: boolean;
  email?: boolean;
  /** Per-monitor Discord webhook URL (posting needs no bot token). */
  discord_webhook_url?: string;
};

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const monitors = sqliteTable(
  "monitors",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    scheduleCron: text("schedule_cron").notNull(),
    graceSeconds: integer("grace_seconds").notNull().default(300),
    status: text("status", { enum: ["up", "down", "paused"] })
      .notNull()
      .default("up"),
    /** 32-hex crypto-random secret; the whole URL is the bearer credential. */
    pingToken: text("ping_token").notNull().unique(),
    lastPingAt: integer("last_ping_at", { mode: "timestamp_ms" }),
    alertChannels: text("alert_channels", { mode: "json" })
      .$type<AlertChannels>()
      .notNull()
      .default(sql`'{}'`),
    /** Slack incoming-webhook URL (per monitor, posted directly). */
    slackWebhookUrl: text("slack_webhook_url"),
    /** Public /status/[slug] page on/off switch. */
    statusPageEnabled: integer("status_page_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("monitors_user_idx").on(t.userId)],
);

export const pings = sqliteTable(
  "pings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    monitorId: integer("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    receivedAt: integer("received_at", { mode: "timestamp_ms" }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("pings_monitor_idx").on(t.monitorId, t.receivedAt)],
);

export const alerts = sqliteTable(
  "alerts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    monitorId: integer("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }).notNull(),
    /** Channels the alert was dispatched to, "+"-joined; "none" if no channel. */
    channel: text("channel").notNull().default("none"),
    /** Why the alert fired + per-channel dispatch outcome (incl. failures). */
    reason: text("reason").notNull(),
    /** Set when the next ping resolves the down-episode. */
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("alerts_monitor_idx").on(t.monitorId, t.sentAt)],
);

export type User = typeof users.$inferSelect;
export type Monitor = typeof monitors.$inferSelect;
export type Ping = typeof pings.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
