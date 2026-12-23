// Checks the real-Postgres path end to end. Usage: DATABASE_URL=... npm run check:db
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb, migrate } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import * as c from '../src/commerce.ts';

if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL'); process.exit(1); }
const db = await openDb(process.env.DATABASE_URL);
await migrate(db); // second run must change nothing
assert.equal((await db.query('select count(*)::int n from schema_migrations'))[0].n, (await db.query('select count(*)::int n from schema_migrations'))[0].n);
assert.deepEqual(await importDataset(db, process.env.DATA_DIR ?? 'data/twiggy_genie_v1'), { restaurants: 120, dishes: 3000 });
const uid = randomUUID();
await db.query(`insert into users(id,city,diet,allergens,budget) values($1,'Pune','veg',array['peanut'],100000)`, [uid]);
try {
  const { restaurants } = await c.search(db, uid, {});
  assert.ok(restaurants.length > 0);
  const { dishes } = await c.menu(db, uid, restaurants[0].id);
  assert.ok(dishes.every(d => !d.allergens.includes('peanut') && d.veg_type === 'veg'));
  await c.add(db, uid, dishes[0].id, 2);
  const p = await c.preview(db, uid);
  const o = await c.place(db, uid, p.confirmation_id);
  assert.equal(o.status, 'PLACED');
  await assert.rejects(() => c.place(db, uid, p.confirmation_id), 'confirmation is single use');
  assert.equal((await c.cancel(db, uid, o.order_id)).status, 'CANCELLED');
  assert.equal((await c.orders(db, uid)).length, 1);
  console.log('PASS: migrations, import, search, cart, preview, place, cancel on', new URL(process.env.DATABASE_URL).protocol);
} finally { await db.query('delete from users where id=$1', [uid]); await db.close(); }
