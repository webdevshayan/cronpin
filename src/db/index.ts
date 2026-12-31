import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

/**
 * Lazy singleton database handle.
 *
 * The client is created on first use (not at import time) so that:
 *  - `next build` never touches the database,
 *  - tests can point DATABASE_URL at a temp file before anything queries.
 *
 * DATABASE_URL shapes: `file:local.db` (local dev) or `libsql://…` (Turso prod).
 */

let _client: Client | null = null;
let _db: ReturnType<typeof createDb> | null = null;

function resolveUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url && url.trim().length > 0) return url.trim();
  // Honest local-dev default; production must be explicit.
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "DATABASE_URL is not set — in production point it at your Turso database (libsql://…).",
    );
  }
  return "file:local.db";
}

function createDb() {
  const authToken = process.env.DATABASE_AUTH_TOKEN?.trim() || undefined;
  _client = createClient({ url: resolveUrl(), authToken });
  return drizzle(_client, { schema });
}

export function getDb() {
  if (!_db) _db = createDb();
  return _db;
}

export function getDbClient(): Client {
  getDb();
  if (!_client) throw new Error("database client not initialised");
  return _client;
}

export type Db = ReturnType<typeof getDb>;
export { schema };
