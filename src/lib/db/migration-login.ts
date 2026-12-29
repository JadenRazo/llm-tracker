// Table changes sign in as another role than the pages and pollers, which may not change tables.

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getDb, type Database } from "@/lib/db";
import { addressOf, readLogin, type ReadSecret } from "./login";
import * as schema from "./schema";

/** Runs a migration as the login in DATABASE_MIGRATE_SECRET_ID, or as the usual one when that is not set. */
export async function withMigrationDb<T>(run: (db: Database) => Promise<T>, env: Record<string, string | undefined> = process.env, read?: ReadSecret): Promise<T> {
  const id = env.DATABASE_MIGRATE_SECRET_ID;
  if (!id) return run(getDb());
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL environment variable is not set");
  const { username, password } = await readLogin(id, read);
  const pool = new Pool({ ...addressOf(env.DATABASE_URL), user: username, password, max: 1, connectionTimeoutMillis: 5_000 });
  try {
    return await run(drizzle(pool, { schema }));
  } finally {
    await pool.end();
  }
}
