import { readFileSync } from 'node:fs';

export interface Db { query<T = any>(sql: string, params?: unknown[]): Promise<T[]>; close(): Promise<void> }

/** Neon/Postgres when url is set, otherwise embedded Postgres (PGlite). */
export async function openDb(url?: string, dir?: string): Promise<Db> {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url });
    await pool.query(schema);
    return { query: async (s, p) => (await pool.query(s, p as any[])).rows, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(dir);
  await lite.exec(schema);
  return { query: async (s, p) => (await lite.query(s, p as any[])).rows as any[], close: () => lite.close() };
}
