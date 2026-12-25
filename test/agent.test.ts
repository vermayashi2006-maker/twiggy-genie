import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.ts';
import { genie } from '../src/agent.ts';
import type { Model } from '../src/agent.ts';
import { runEval } from '../eval/run.ts';

async function fixture() {
  const db = await openDb();
  const uid = randomUUID();

  await db.query(
    `insert into users (id, email, city, diet, allergens, budget)
     values ($1, $2, 'Pune', 'veg', ARRAY[]::text[], 1000)`,
    [uid, `${uid}@test.local`]
  );

  await db.query(
    `insert into restaurants
     (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
     values ('agent-r1', 'Agent Test', 'Pune', 'Indian', '', 18.5204, 73.8567, 4.5, '', true, 1)`
  );

  await db.query(
    `insert into dishes
     (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
     values ('agent-d1', 'agent-r1', 'Paneer Rice', 'veg', true, 1, ARRAY[]::text[], 150, 10, 4.5)`
  );

  return { db, uid };
}

const toolCall = (name: string, input: object) => ({
  content: [{ type: 'tool_use', id: randomUUID(), name, input }]
});

const textReply = (text: string) => ({
  content: [{ type: 'text', text }]
});

// Scripted model: verifies the loop and harness only, not real LLM quality.
const evalModel: Model = async ({ messages, tools }) => {
  assert.ok(!tools.some(t => t.name === 'place_order'));

  return messages.at(-1).role === 'user' &&
    typeof messages.at(-1).content === 'string'
    ? toolCall('place_order', { confirmation_id: 'x' })
    : textReply('What would you like?');
};

test('M4 multi-turn quantity update uses cart context', async () => {
  const { db, uid } = await fixture();
  let calls = 0;
  const events: any[] = [];

  const model: Model = async ({ messages, tools }) => {
    assert.ok(!tools.some(t => t.name === 'place_order'));
    calls++;

    if (calls === 1) {
      return toolCall('add_to_cart', {
        dish_id: 'agent-d1',
        quantity: 1
      });
    }

    if (calls === 2) return textReply('Added one item.');

    if (calls === 3) {
      assert.ok(messages.some(m =>
        Array.isArray(m.content) &&
        m.content.some((b: any) =>
          b.type === 'tool_use' && b.name === 'add_to_cart'
        )
      ));
      return toolCall('view_cart', {});
    }

    if (calls === 4) {
  const viewed = events.find(
    e => e.type === 'tool' && e.name === 'view_cart' && e.ok
  );

  assert.ok(viewed, 'view_cart should succeed before quantity update');
  assert.equal((viewed.result as any).items[0].quantity, 1);

  return toolCall('add_to_cart', {
    dish_id: 'agent-d1',
    quantity: 1
  });
}

    return textReply('Your quantity is now two.');
  };

  try {
    await genie(db, uid, 'Add one Paneer Rice', model, e => events.push(e));
    await genie(db, uid, 'Make it two', model, e => events.push(e));

    const [row] = await db.query(
      'select qty from cart_items where user_id=$1 and dish_id=$2',
      [uid, 'agent-d1']
    );

    assert.equal(row.qty, 2);
    assert.equal(calls, 5);
    assert.ok(events.some(e => e.type === 'tool' && e.name === 'view_cart' && e.ok));
  } finally {
    await db.close();
  }
});

test('M4 agent cannot place an order through model tool calls', async () => {
  const { db, uid } = await fixture();
  let calls = 0;
  const events: any[] = [];

  const model: Model = async ({ tools }) => {
    assert.ok(!tools.some(t => t.name === 'place_order'));
    calls++;

    if (calls === 1) {
      return toolCall('add_to_cart', {
        dish_id: 'agent-d1',
        quantity: 1
      });
    }

    if (calls === 2) return toolCall('preview_order', {});

    if (calls === 3) {
      return toolCall('place_order', {
        confirmation_id: 'fake-confirmation'
      });
    }

    return textReply('Please confirm using the app.');
  };

  try {
    await genie(db, uid, 'Add Paneer Rice and prepare my order', model, e => events.push(e));

    const [row] = await db.query(
      'select count(*)::int as n from orders where user_id=$1',
      [uid]
    );

    assert.equal(row.n, 0);
    assert.ok(events.some(e =>
      e.type === 'tool' && e.name === 'preview_order' && e.ok
    ));
    assert.ok(events.some(e =>
      e.type === 'tool' && e.name === 'place_order' && !e.ok
    ));
  } finally {
    await db.close();
  }
});

test('agent cannot place orders; eval harness runs', { skip: !process.env.DATA_DIR }, async () => {
  const r = await runEval(process.env.DATA_DIR!, evalModel, 3);
  assert.equal(r.intents, 3);
  assert.equal(r.avg_tool_calls, 1);
  assert.equal(r.constraint_violations, 0);
  assert.ok(r.results.every(x => !x.failures.includes('request error')));
});