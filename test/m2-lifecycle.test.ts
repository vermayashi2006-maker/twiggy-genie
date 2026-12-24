import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.ts';
import { advanceOrders, track } from '../src/commerce.ts';

test('M2 order lifecycle simulator', async () => {
  const db = await openDb();
  const uid = randomUUID();
  const orderId = randomUUID();

  try {
    await db.query(
      `insert into users (id, email, city, diet, allergens, budget)
       values ($1, $2, 'Pune', 'veg', ARRAY[]::text[], 500)`,
      [uid, `${uid}@test.local`]
    );

    await db.query(
      `insert into orders
       (id, user_id, restaurant_id, items, total, address, eta_minutes)
       values ($1, $2, 'test-restaurant', '[]'::jsonb, 100, 'Pune', 20)`,
      [orderId, uid]
    );

    assert.equal((await track(db, uid, orderId)).status, 'PLACED');

    const expected = [
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED'
    ];

    for (const status of expected) {
      await db.query(
        `update orders
         set status_updated_at = now() - interval '60 seconds'
         where id = $1`,
        [orderId]
      );

      await advanceOrders(db);

      assert.equal((await track(db, uid, orderId)).status, status);
    }

    await advanceOrders(db);

    assert.equal((await track(db, uid, orderId)).status, 'DELIVERED');

    console.log('M2 lifecycle simulator verified successfully.');
  } finally {
    await db.close();
  }
});
