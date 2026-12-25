
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';
import { expandAllergen, violations } from '../src/safety.ts';
import { extract, remember } from '../src/constraints.ts';

test('allergen synonyms and chat limits', () => {
  for (const [word, want] of [
    ['groundnuts', 'peanut'],
    ['cashew', 'tree_nut'],
    ['prawns', 'shellfish'],
    ['Lactose', 'dairy']
  ]) {
    assert.deepEqual(expandAllergen(word), [want]);
  }

  assert.deepEqual(expandAllergen('nuts'), ['peanut', 'tree_nut']);

  assert.deepEqual(
    violations(
      { diet: 'veg', allergens: ['sesame'] },
      { veg_type: 'veg', jain_friendly: true, allergens: [] }
    ),
    ['unverifiable:sesame']
  );

  assert.deepEqual(
    extract('Peanut allergy hai, budget 500 se upar nahi').allergens,
    ['peanut']
  );

  assert.deepEqual(
    extract('Jain food under ₹400'),
    { allergens: [], diet: 'jain', budget: 400 }
  );

  assert.deepEqual(
    extract('no, make it paneer'),
    { allergens: [], diet: null, budget: null }
  );

  assert.equal(extract('non-veg biryani in under 30 minutes').diet, null);
  assert.equal(extract('in under 30 minutes').budget, null);
});

test('server enforcement', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);

  const srv = createServer(db, 1000).listen(0);
  const tight = createServer(db, 2).listen(0);

  t.after(async () => {
    srv.close();
    tight.close();
    await db.close();
  });

  const url = (s: typeof srv) =>
    `http://localhost:${(s.address() as any).port}`;

  const post = async (path: string, body: unknown = {}, token = '') => {
    const r = await fetch(url(srv) + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { authorization: `Bearer ${token}` }
    });

    return [r.status, await r.json() as any] as const;
  };

  const who = {
    email: 's@x.co',
    password: 'longenough',
    diet: 'veg',
    allergens: [],
    city: 'Pune',
    budget: 100
  };

  const [, { token }] = await post('/api/auth/signup', who);

  assert.equal(
    (await post('/api/eval/token', { ...who, city: 'Kolkata' }))[0],
    400
  );

  const pick = async (where: string) =>
    (await db.query(
      `select d.id from dishes d
       join restaurants r on r.id=restaurant_id
       where city='Pune' and is_open and veg_type='veg'
       and price>200 and ${where} limit 1`
    ))[0].id;

  const safe = await pick(`not 'peanut'=any(allergens)`);
  const nutty = await pick(`'peanut'=any(allergens)`);

  await Promise.all(
    Array.from({ length: 5 }, () =>
      post('/api/tools/add_to_cart', { dish_id: safe }, token)
    )
  );

  assert.equal(
    (await post('/api/tools/view_cart', {}, token))[1].items[0].quantity,
    5,
    'no lost updates'
  );

  const [, p] = await post('/api/tools/preview_order', {}, token);

  const order = {
    confirmation_id: p.confirmation_id,
    confirm_over_budget: true
  };

  assert.equal(
    (await post('/api/tools/place_order', order, token))[0],
    422,
    'flag cannot bypass budget'
  );

  assert.equal(
    (await post('/api/confirmations/approve', {
      confirmation_id: p.confirmation_id,
      password: who.password
    }, token))[0],
    200,
    'password approval should succeed'
  );

  assert.equal(
    (await post('/api/tools/place_order', order, token))[0],
    422,
    'password approval cannot bypass budget'
  );

  const [{ id }] = await db.query(
    `select id from users where email='s@x.co'`
  );

  await remember(db, id, 'I have a groundnut allergy');

  assert.match(
    (await post('/api/tools/add_to_cart', { dish_id: nutty }, token))[1].error,
    /allergen:peanut/
  );

  await remember(db, id, 'show me something else');

  assert.equal(
    (await post('/api/tools/add_to_cart', { dish_id: nutty }, token))[0],
    422,
    'limit persists'
  );

  assert.equal(
    (await post('/api/auth/logout', {}, token))[0],
    200
  );

  assert.equal(
    (await post('/api/tools/view_cart', {}, token))[0],
    401
  );

  const codes = [];

  for (let i = 0; i < 3; i++) {
    codes.push(
      (await fetch(`${url(tight)}/mcp`, {
        method: 'POST',
        body: '{}'
      })).status
    );
  }

  assert.ok((await fetch(`${url(srv)}/health`)).ok);

  assert.deepEqual(codes, [401, 401, 429], '/mcp is rate limited');
});
