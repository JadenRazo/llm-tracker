import { sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";

/**
 * Fixed additive migration, called explicitly by deployment, never by a page.
 * Creates only new tables; no existing table is altered.
 */
export async function migrateLineup(db: Database = getDb()) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '15s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(807132, 0)`);
    await tx.execute(sql`create table if not exists lineup_states (
      provider text primary key,
      entries jsonb not null default '[]'::jsonb,
      excluded jsonb not null default '[]'::jsonb,
      watch jsonb not null default '[]'::jsonb,
      flagship_id text,
      discovered_at timestamptz,
      attempted_at timestamptz,
      error text
    )`);
    await tx.execute(sql`create table if not exists model_profiles (
      provider text not null, model_id text not null,
      name text not null,
      fields jsonb not null default '{}'::jsonb,
      sources jsonb not null default '[]'::jsonb,
      identity_error text,
      first_listed_at timestamptz not null default now(),
      attempted_at timestamptz,
      primary key (provider, model_id)
    )`);
    await tx.execute(sql`create table if not exists lineup_documents (
      url text primary key, provider text not null, body text not null, hash text not null,
      etag text, last_modified text, fetched_at timestamptz not null default now()
    )`);
  });
  return { ok: true, migration: "lineup-v1" } as const;
}
