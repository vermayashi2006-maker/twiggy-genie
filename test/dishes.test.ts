import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';

test('dish search and saved preferences', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 1000).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`;
  const token = async (p: object) => (await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ allergens: [], city: 'Pune', budget: 500, diet: 'veg', ...p }) })).json() as any).token;
  const get = async (path: string, tk: string, body?: unknown) => (await fetch(base + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { authorization: `Bearer ${tk}` } })).json() as Promise<any>;

  const veg = await token({ allergens: ['groundnut'] }), jain = await token({ diet: 'jain' }), non = await token({ diet: 'nonveg', allergens: [] });
  const a = await get('/api/dishes?q=a', veg), j = await get('/api/dishes?max_price=250', jain), n = await get('/api/dishes', non);
  assert.ok(a.length && a.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.name.toLowerCase().includes('a')));
  assert.ok(j.length && j.every((d: any) => d.jain_friendly && d.veg_type === 'veg' && d.price <= 250));
  assert.ok(n.some((d: any) => d.veg_type === 'nonveg'));
  const names = (await get('/api/dishes?q=zzzz', veg)).length;
  assert.equal(names, 0);

  await get('/api/preferences', veg, { add: 'likes South Indian' });
  assert.equal((await get('/api/preferences', veg)).length, 1);
  assert.equal((await get('/api/preferences', jain)).length, 0, 'isolated');
  const [p] = await get('/api/preferences', veg);
  assert.equal((await get('/api/preferences', jain, { remove: p.id })).length, 0);
  assert.equal((await get('/api/preferences', veg, { remove: p.id })).length, 0);
  assert.equal((await fetch(`${base}/api/preferences`)).status, 401);
});
