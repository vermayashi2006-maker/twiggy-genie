import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';
import { importDataset } from '../src/dataset.ts';
import { violations } from '../src/safety.ts';

test('M1 and dataset', async t => {
  const db = await openDb();
  const srv = createServer(db).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`;
  const call = async (path: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET') => {
    const r = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return [r.status, await r.json() as any] as const;
  };
  const p = { diet: 'veg', allergens: ['Peanuts'], city: 'Pune', budget: 500 };

  await t.test('import is idempotent', { skip: !process.env.DATA_DIR }, async () => {
    for (let i = 0; i < 2; i++) assert.deepEqual(await importDataset(db, process.env.DATA_DIR!), { restaurants: 120, dishes: 3000 });
  });
  await t.test('eval token and isolation', async () => {
    const [, a] = await call('/api/eval/token', p);
    const [, b] = await call('/api/eval/token', { ...p, diet: 'jain' });
    assert.deepEqual((await call('/api/profile', undefined, a.token))[1].allergens, ['peanut']);
    await call('/api/profile', { ...p, city: 'Delhi' }, b.token, 'PUT');
    assert.equal((await call('/api/profile', undefined, a.token))[1].city, 'Pune');
    assert.equal((await call('/api/profile'))[0], 401);
    assert.equal((await call('/api/eval/token', { ...p, diet: 'vegan' }))[0], 400);
  });
  await t.test('signup and login', async () => {
    const c = { email: 'a@b.co', password: 'longenough' };
    assert.equal((await call('/api/auth/signup', { ...p, ...c }))[0], 200);
    assert.equal((await call('/api/auth/signup', { ...p, ...c }))[0], 409);
    assert.equal((await call('/api/auth/login', c))[0], 200);
    assert.equal((await call('/api/auth/login', { ...c, password: 'wrongpass' }))[0], 401);
  });
  await t.test('diet and allergen rules', () => {
    const veg = { veg_type: 'veg' as const, jain_friendly: false, allergens: ['dairy'] };
    assert.deepEqual(violations({ diet: 'jain', allergens: [] }, veg), ['diet:jain']);
    assert.deepEqual(violations({ diet: 'veg', allergens: ['dairy'] }, veg), ['allergen:dairy']);
    assert.deepEqual(violations({ diet: 'eggetarian', allergens: [] }, { ...veg, veg_type: 'nonveg' }), ['diet:eggetarian']);
  });
});
