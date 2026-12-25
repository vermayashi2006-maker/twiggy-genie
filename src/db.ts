import { readdirSync, readFileSync } from 'node:fs';

export interface Db { query<T = any>(sql: string, params?: unknown[]): Promise<T[]>; close(): Promise<void> }

/** Applies src/migrations/*.sql once each, in name order. Add new changes as new files; never edit applied ones. */
export async function migrate(db: Db) {
  await db.query('create table if not exists schema_migrations(name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query('select name from schema_migrations')).map(r => r.name));
  const dir = new URL('./migrations/', import.meta.url);
  for (const name of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    await db.query(readFileSync(new URL(name, dir), 'utf8'));
    await db.query('insert into schema_migrations(name) values($1)', [name]);
  }
}

/** Neon/Postgres when url is set, otherwise embedded Postgres (PGlite). */
export async function openDb(url?: string, dir?: string): Promise<Db> {
  let db: Db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX ?? 5) });
    pool.on('error', (err) => {
      console.error('PostgreSQL idle connection error:', err.message);
    });
    db = { query: async (s, p) => (await pool.query(s, p as any[])).rows, close: () => pool.end() };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = new PGlite(dir);
    db = { query: async (s, p) => (p?.length ? await lite.query(s, p as any[]) : (await lite.exec(s)).at(-1) ?? { rows: [] }).rows as any[], close: () => lite.close() };
  }
  await migrate(db);
  return db;
}
