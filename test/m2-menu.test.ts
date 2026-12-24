import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.ts';
import { menu } from '../src/commerce.ts';

test('M2 menu returns numeric ETA and safe dishes', async () => {
  const db = await openDb();
  const uid = randomUUID();

  try {
    await db.query(
      `insert into users (id, email, city, diet, allergens, budget, lat, lng)
       values ($1, $2, 'Pune', 'veg', ARRAY['peanut']::text[], 1000, 18.5204, 73.8567)`,
      [uid, `${uid}@test.local`]
    );

    await db.query(
      `insert into restaurants
       (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
       values ('menu-r1', 'Menu Test', 'Pune', 'Indian', '', 18.5204, 73.8567, 4.5, '', true, 1)`
    );

    await db.query(
      `insert into dishes
       (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
       values
       ('menu-d1', 'menu-r1', 'Paneer Rice', 'veg', true, 1, ARRAY[]::text[], 150, 10, 4.5),
       ('menu-d2', 'menu-r1', 'Peanut Curry', 'veg', true, 2, ARRAY['peanut']::text[], 100, 10, 4.0)`
    );

    const result = await menu(db, uid, 'menu-r1');

    assert.equal(result.dishes.length, 1);
    assert.equal(result.dishes[0].id, 'menu-d1');
    assert.equal(typeof result.dishes[0].eta_minutes, 'number');
    assert.ok(result.dishes[0].eta_minutes >= 10);

    console.log('M2 menu ETA and safety verified successfully.');
  } finally {
    await db.close();
  }
});