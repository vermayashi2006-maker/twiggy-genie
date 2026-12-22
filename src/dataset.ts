import { readFileSync } from 'node:fs';
import type { Db } from './db.ts';

/** Idempotent upsert. Dataset text is stored as data only. */
export async function importDataset(db: Db, dir: string) {
  for (const table of ['restaurants', 'dishes']) {
    const rows: Record<string, unknown>[] = JSON.parse(readFileSync(`${dir}/${table}.json`, 'utf8'));
    const set = Object.keys(rows[0]).filter(k => k !== 'id').map(k => `${k}=excluded.${k}`).join(',');
    await db.query(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)
      on conflict (id) do update set ${set}`, [JSON.stringify(rows)]);
  }
  const [c] = await db.query('select (select count(*) from restaurants)::int restaurants, (select count(*) from dishes)::int dishes');
  return c as { restaurants: number; dishes: number };
}
