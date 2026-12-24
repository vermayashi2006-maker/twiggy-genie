import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.ts';
import { search } from '../src/commerce.ts';

test('M2 restaurant search filters and safety', async () => {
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
       values
       ('r1', 'Budget Kitchen', 'Pune', 'Indian', '', 18.5204, 73.8567, 4.5, '', true, 1),
       ('r2', 'Premium Kitchen', 'Pune', 'Chinese', '', 18.5204, 73.8567, 4.8, '', true, 3),
       ('r3', 'Closed Kitchen', 'Pune', 'Indian', '', 18.5204, 73.8567, 5.0, '', false, 1)`
    );

    await db.query(
      `insert into dishes
       (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
       values
       ('d1', 'r1', 'Paneer Rice', 'veg', true, 1, ARRAY[]::text[], 150, 10, 4.5),
       ('d2', 'r2', 'Veg Noodles', 'veg', true, 2, ARRAY[]::text[], 300, 20, 4.8),
       ('d3', 'r3', 'Veg Thali', 'veg', true, 1, ARRAY[]::text[], 100, 10, 5.0),
       ('d4', 'r1', 'Peanut Curry', 'veg', true, 2, ARRAY['peanut']::text[], 100, 10, 4.0)`
    );

    const all = (await search(db, uid, {})).restaurants;
    assert.equal(all.length, 2);
    assert.deepEqual(all.map(r => r.id).sort(), ['r1', 'r2']);

    const cuisine = (await search(db, uid, { cuisine: 'Chinese' })).restaurants;
    assert.equal(cuisine.length, 1);
    assert.equal(cuisine[0].id, 'r2');

    const price = (await search(db, uid, { max_price: 150 })).restaurants;
    assert.equal(price.length, 1);
    assert.equal(price[0].id, 'r1');

    const rating = (await search(db, uid, { min_rating: 4.6 })).restaurants;
    assert.equal(rating.length, 1);
    assert.equal(rating[0].id, 'r2');

    const eta = (await search(db, uid, { max_eta: 5 })).restaurants;
    assert.equal(eta.length, 0);

    const query = (await search(db, uid, { query: 'paneer' })).restaurants;
    assert.equal(query.length, 1);

    console.log('M2 restaurant search filters verified successfully.');
  } finally {
    await db.close();
  }
});