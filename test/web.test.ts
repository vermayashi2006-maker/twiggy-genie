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
});
