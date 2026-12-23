import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';

test('web assets, orders and favourites', async t => {
  const db = await openDb(), srv = createServer(db).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`;
  for (const p of ['/', '/app.js', '/style.css']) assert.equal((await fetch(base + p)).status, 200);
  assert.equal((await fetch(`${base}/api/orders`)).status, 401);
  assert.equal((await fetch(`${base}/api/favourites`)).status, 401);
  assert.equal((await fetch(`${base}/api/notifications`)).status, 401);
  const home = await fetch(base);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('access-control-allow-origin'), null);
  process.env.CORS_ORIGIN = 'https://app.example';
  t.after(() => { delete process.env.CORS_ORIGIN; });
  const pre = await fetch(`${base}/api/orders`, { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.example');
  const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune', budget: 5 }) })).json() as any;
  assert.deepEqual(await (await fetch(`${base}/api/notifications`, { headers: { authorization: `Bearer ${token}` } })).json(), []);
  const { migrate } = await import('../src/db.ts');
  await migrate(db);
  assert.equal((await db.query('select count(*)::int n from schema_migrations'))[0].n, (await import('node:fs')).readdirSync(new URL('../src/migrations/', import.meta.url)).length, 'each migration applies once');
});
