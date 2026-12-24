import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';

test('M1 cart and order ownership isolation', async t => {
  const db = await openDb();
  const srv = createServer(db).listen(0);

  t.after(async () => {
    srv.close();
    await db.close();
  });

  const base = `http://localhost:${(srv.address() as any).port}`;

  const call = async (
    path: string,
    body?: unknown,
    token?: string
  ) => {
    const r = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: token
        ? { authorization: `Bearer ${token}` }
        : {}
    });
    return [r.status, await r.json() as any] as const;
  };

  const profile = {
    diet: 'veg',
    allergens: [],
    city: 'Pune',
    budget: 500
  };

  const [, a] = await call('/api/eval/token', profile);
  const [, b] = await call('/api/eval/token', profile);

  assert.ok(a.token);
  assert.ok(b.token);

  await db.query(`
    insert into restaurants
    (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
    values
    ('m1-test-r1','M1 Test Restaurant','Pune','Indian','Test restaurant',
     18.5204,73.8567,4.5,'09:00-23:00',true,1)
  `);

  await db.query(`
    insert into dishes
    (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
    values
    ('m1-test-d1','m1-test-r1','Test Veg Dish','veg',true,1,
     ARRAY[]::text[],100,10,4.5)
  `);

  await t.test('User B cannot see User A cart', async () => {
    const [addStatus, added] = await call(
      '/api/tools/add_to_cart',
      { dish_id: 'm1-test-d1', quantity: 1 },
      a.token
    );

    assert.equal(addStatus, 200);
    assert.equal(added.items.length, 1);

    const [statusB, cartB] = await call(
      '/api/tools/view_cart',
      {},
      b.token
    );

    assert.equal(statusB, 200);
    assert.equal(cartB.items.length, 0);
    assert.equal(cartB.total, 0);
  });

  let orderId = '';

  await t.test('User A can place their own order', async () => {
    const [previewStatus, preview] = await call(
      '/api/tools/preview_order',
      {},
      a.token
    );

    assert.equal(previewStatus, 200);
    assert.ok(preview.confirmation_id);

    const [placeStatus, placed] = await call(
      '/api/tools/place_order',
      { confirmation_id: preview.confirmation_id },
      a.token
    );

    assert.equal(placeStatus, 200);
    assert.ok(placed.order_id);
    orderId = placed.order_id;

    const [, cartA] = await call(
      '/api/tools/view_cart',
      {},
      a.token
    );

    assert.equal(cartA.items.length, 0);
  });

  await t.test('User B cannot track or cancel User A order', async () => {
    assert.ok(orderId);

    const [trackStatus] = await call(
      '/api/tools/track_order',
      { order_id: orderId },
      b.token
    );

    assert.equal(trackStatus, 404);

    const [cancelStatus] = await call(
      '/api/tools/cancel_order',
      { order_id: orderId },
      b.token
    );

    assert.equal(cancelStatus, 404);

    const [ownerStatus, ownerOrder] = await call(
      '/api/tools/track_order',
      { order_id: orderId },
      a.token
    );

    assert.equal(ownerStatus, 200);
    assert.equal(ownerOrder.order_id, orderId);
  });
});
