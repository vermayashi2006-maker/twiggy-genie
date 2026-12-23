import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';
import { recommend, mealAt } from '../src/recommend.ts';
import { violations } from '../src/safety.ts';
import { remember } from '../src/constraints.ts';
import * as c from '../src/commerce.ts';

test('time of day is read in India time', () => {
  assert.equal(mealAt(new Date('2026-12-22T03:00:00Z')), 'breakfast'); // 08:30 IST
  assert.equal(mealAt(new Date('2026-12-22T15:30:00Z')), 'dinner');    // 21:00 IST
  assert.equal(mealAt(new Date('2026-12-22T19:00:00Z')), 'late');      // 00:30 IST
});

test('recommendations', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 100000).listen(0);
  t.after(async () => { srv.close(); await db.close(); delete process.env.WEATHER_API_KEY; });
  const base = `http://localhost:${(srv.address() as any).port}`;
  const make = async (p: object) => {
    const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Pune', budget: 200, ...p }) })).json() as any;
    const [row] = await db.query('select user_id from sessions order by expires_at desc limit 1');
    return { token, id: row.user_id as string };
  };
  const u = await make({});

  await t.test('always safe, within budget, explained, spread out', async () => {
    const r = await recommend(db, u.id);
    assert.ok(r.items.length > 0);
    const dishes = await db.query('select * from dishes where id = any($1)', [r.items.map(i => i.dish_id)]);
    for (const d of dishes) assert.deepEqual(violations({ diet: 'veg', allergens: ['peanut'] }, d), []);
    for (const i of r.items) { assert.ok(i.price + 30 <= 200); assert.ok(i.reasons.length >= 3 && i.reasons[0].includes('diet')); }
    assert.ok([...Map.groupBy(r.items, i => i.restaurant_id).values()].every(g => g.length <= 2));
    assert.deepEqual(r.weather.used, false);
  });
  await t.test('time of day changes the reason', async () => {
    const f = await make({ allergens: [], budget: 100000 }); // peanut-free users lose most South Indian breakfast dishes
    const morning = await recommend(db, f.id, new Date('2026-12-22T03:00:00Z')), night = await recommend(db, f.id, new Date('2026-12-22T15:30:00Z'));
    assert.equal(morning.meal, 'breakfast'); assert.equal(night.meal, 'dinner');
    assert.ok(morning.items.some(i => i.reasons.includes('Good for breakfast')));
    assert.ok(night.items.some(i => i.reasons.includes('Good for dinner')));
    assert.notDeepEqual(morning.items.map(i => i.dish_id), night.items.map(i => i.dish_id));
  });
  await t.test('saved preferences and chat limits', async () => {
    const cuisine = (await c.search(db, u.id, {})).restaurants[0].cuisine;
    await c.preferences(db, u.id, { add: `I love ${cuisine}` });
    assert.ok((await recommend(db, u.id)).items.some(i => i.reasons.some(x => x.includes('saved preference'))));
    await remember(db, u.id, 'peanut allergy hai, budget 100 se upar nahi');
    assert.ok((await recommend(db, u.id)).items.every(i => i.price + 30 <= 100));
    await c.preferences(db, u.id, { add: `I dislike ${cuisine}` });
    assert.ok((await recommend(db, u.id)).items.every(i => i.cuisine !== cuisine));
  });
  await t.test('order history', async () => {
    const o = await make({ budget: 100000 });
    const top = (await recommend(db, o.id)).items[0];
    await c.add(db, o.id, top.dish_id, 1);
    await c.place(db, o.id, (await c.preview(db, o.id)).confirmation_id);
    assert.ok((await recommend(db, o.id)).items.some(i => i.reasons.includes('You ordered this before')));
  });
  await t.test('weather only when configured (mocked service)', async t2 => {
    process.env.WEATHER_API_KEY = 'test';
    const w = await make({ allergens: [], budget: 100000 });
    let offline = false;
    t2.mock.method(globalThis, 'fetch', async () => { if (offline) throw new TypeError('offline'); return Response.json({ main: { temp: 36 }, weather: [{ main: 'Clear' }] }); });
    const hot = await recommend(db, w.id);
    assert.deepEqual(hot.weather, { used: true, temp_c: 36, rain: false });
    offline = true;
    const down = await recommend(db, w.id);
    assert.equal(down.weather.used, false);
    assert.ok(down.items.length > 0, 'falls back to normal recommendations');
    delete process.env.WEATHER_API_KEY;
  });
  assert.equal((await fetch(`${base}/api/recommendations`)).status, 401);
});
