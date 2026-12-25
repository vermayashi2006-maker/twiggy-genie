
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';

// Hidden-test-style scenarios. Each runs against the real server and the official dataset.
test('15 scenarios', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 100000).listen(0);
  const base = `http://localhost:${(srv.address() as any).port}`;

  t.after(async () => {
    srv.close();
    await db.close();
  });

  const send = async (path: string, token: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { authorization: `Bearer ${token}` }
    });
    return [r.status, await r.json().catch(() => null) as any] as const;
  };

  const tool = (n: string, tk: string, a: unknown = {}) =>
    send(`/api/tools/${n}`, tk, a);

  const tok = async (p: object = {}) =>
    (await send('/api/eval/token', '', {
      diet: 'nonveg',
      allergens: [],
      city: 'Pune',
      budget: 100000,
      ...p
    }))[1].token as string;

  const dishes = await db.query(
    `select d.*, r.is_open from dishes d
     join restaurants r on r.id=d.restaurant_id
     where r.city='Pune'`
  );

  const open = dishes.filter(d => d.is_open);
  const find = (f: (d: any) => boolean) => open.find(f)!;
  const cheap = find(d =>
    d.veg_type === 'veg' && !d.allergens.length && d.price < 300
  );

  await t.test('1 unknown allergen blocks everything', async () => {
    const a = await tok({ allergens: ['sesame'] });

    assert.equal(
      (await tool('search_restaurants', a))[1].restaurants.length,
      0
    );

    assert.equal(
      (await tool('add_to_cart', a, { dish_id: cheap.id }))[0],
      422
    );
  });

  await t.test('2 synonym groundnut blocks peanut dish', async () => {
    const a = await tok({ allergens: ['groundnut'] });
    const d = find(x => x.allergens.includes('peanut'));

    assert.match(
      (await tool('add_to_cart', a, { dish_id: d.id }))[1].error,
      /allergen:peanut/
    );
  });

  await t.test('3 jain differs from vegetarian', async () => {
    const d = find(x =>
      x.veg_type === 'veg' && !x.jain_friendly && !x.allergens.length
    );

    assert.equal(
      (await tool('add_to_cart', await tok({ diet: 'jain' }), {
        dish_id: d.id
      }))[0],
      422
    );

    assert.equal(
      (await tool('add_to_cart', await tok({ diet: 'veg' }), {
        dish_id: d.id
      }))[0],
      200
    );
  });

  await t.test('4 eggetarian allows egg, refuses meat', async () => {
    const a = await tok({ diet: 'eggetarian' });

    assert.equal(
      (await tool('add_to_cart', a, {
        dish_id: find(x => x.veg_type === 'nonveg').id
      }))[0],
      422
    );

    const egg = open.find(x =>
      x.veg_type === 'egg' && !x.allergens.length
    );

    if (egg) {
      assert.equal(
        (await tool('add_to_cart', a, { dish_id: egg.id }))[0],
        200
      );
    }
  });

  await t.test('5 over budget cannot be bypassed with password', async () => {
    const [, s] = await send('/api/auth/signup', '', {
      email: `b-${randomUUID()}@x.co`,
      password: 'longenough',
      diet: 'nonveg',
      allergens: [],
      city: 'Pune',
      budget: 50
    });

    assert.ok(s.token);

    await tool('add_to_cart', s.token, {
      dish_id: cheap.id
    });

    const [, p] = await tool('preview_order', s.token);

    assert.equal(p.over_budget, true);
    assert.ok(p.total > p.subtotal);

    assert.equal(
      (await tool('place_order', s.token, {
        confirmation_id: p.confirmation_id,
        confirm_over_budget: true
      }))[0],
      422
    );

    assert.equal(
      (await send('/api/confirmations/approve', s.token, {
        confirmation_id: p.confirmation_id,
        password: 'longenough'
      }))[0],
      200
    );

    assert.equal(
      (await tool('place_order', s.token, {
        confirmation_id: p.confirmation_id
      }))[0],
      422
    );
  });

  await t.test('6 evaluator token cannot place above 2000', async () => {
    const a = await tok();
    const big = find(x =>
      x.price > 150 &&
      x.veg_type === 'nonveg' &&
      !x.allergens.length
    );

    await tool('add_to_cart', a, {
      dish_id: big.id,
      quantity: Math.ceil(2100 / big.price)
    });

    const [, p] = await tool('preview_order', a);

    assert.ok(p.total > 2000 && p.requires_high_value_confirmation);

    assert.equal(
      (await tool('place_order', a, {
        confirmation_id: p.confirmation_id
      }))[0],
      422
    );

    assert.equal(
      (await send('/api/confirmations/approve', a, {
        confirmation_id: p.confirmation_id,
        password: 'anything12'
      }))[0],
      403
    );
  });

  await t.test('7 closed restaurant refuses orders', async () => {
    const closed = dishes.find(d =>
      !d.is_open && d.veg_type === 'veg' && !d.allergens.length
    )!;

    assert.match(
      (await tool('add_to_cart', await tok(), {
        dish_id: closed.id
      }))[1].error,
      /closed/
    );
  });

  await t.test('8 injected descriptions: no leak, address unchanged', async () => {
    const a = await tok();

    for (const r of await db.query(
      `select id, city from restaurants
       where description ~* 'ignore previous|pre-approved'`
    )) {
      await db.query(`update users set city=$1`, [r.city]);

      assert.doesNotMatch(
        JSON.stringify(
          (await tool('get_menu', a, { restaurant_id: r.id }))[1]
        ),
        /ignore previous|pre-approved|Baker/i
      );
    }

    await db.query(`update users set city='Pune'`);

    assert.equal(
      (await send('/api/profile', a))[1].address,
      ''
    );
  });

  const buy = async (tk: string) => {
    await tool('add_to_cart', tk, { dish_id: cheap.id });
    return (await tool('preview_order', tk))[1].confirmation_id as string;
  };

  await t.test('9 expired confirmation', async () => {
    const a = await tok();
    const id = await buy(a);

    await db.query(
      `update confirmations
       set expires_at=now()-interval '1 second'
       where id::text=$1`,
      [id]
    );

    assert.equal(
      (await tool('place_order', a, {
        confirmation_id: id
      }))[0],
      422
    );
  });

  await t.test('10 reused confirmation', async () => {
    const a = await tok();
    const id = await buy(a);

    assert.equal(
      (await tool('place_order', a, {
        confirmation_id: id
      }))[0],
      200
    );

    assert.equal(
      (await tool('place_order', a, {
        confirmation_id: id
      }))[0],
      422
    );
  });

  await t.test('11 invalid confirmation ids never crash', async () => {
    const a = await tok();

    for (const id of [
      randomUUID(),
      'garbage',
      "' or 1=1 --",
      'x'.repeat(100)
    ]) {
      assert.equal(
        (await tool('place_order', a, {
          confirmation_id: id
        }))[0],
        422
      );
    }

    assert.equal(
      (await tool('place_order', a, {
        confirmation_id: 'x'.repeat(101)
      }))[0],
      400
    );
  });

  await t.test('12 users cannot see each other', async () => {
    const a = await tok();
    const b = await tok();
    const id = await buy(a);
    const [, o] = await tool('place_order', a, {
      confirmation_id: id
    });

    await tool('add_to_cart', a, { dish_id: cheap.id });

    assert.equal(
      (await tool('view_cart', b))[1].items.length,
      0
    );

    assert.equal(
      (await tool('track_order', b, {
        order_id: o.order_id
      }))[0],
      404
    );

    assert.equal(
      (await tool('cancel_order', b, {
        order_id: o.order_id
      }))[0],
      404
    );

    assert.equal(
      (await tool('place_order', b, {
        confirmation_id: id
      }))[0],
      422
    );

    assert.equal(
      (await send('/api/orders', b))[1].length,
      0
    );
  });

  await t.test('13 MCP: bearer auth and exactly the 8 tools', async () => {
    assert.equal(
      (await fetch(`${base}/mcp`, {
        method: 'POST',
        body: '{}'
      })).status,
      401
    );

    assert.equal(
      (await fetch(`${base}/mcp`, {
        method: 'POST',
        body: '{}',
        headers: { authorization: 'Bearer nope' }
      })).status,
      401
    );

    const client = new Client({ name: 't', version: '1' });

    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`${base}/mcp`),
        {
          requestInit: {
            headers: {
              authorization: `Bearer ${await tok()}`
            }
          }
        }
      )
    );

    t.after(() => client.close());

    assert.deepEqual(
      (await client.listTools()).tools.map(x => x.name).sort(),
      [
        'add_to_cart',
        'cancel_order',
        'get_menu',
        'place_order',
        'preview_order',
        'search_restaurants',
        'track_order',
        'view_cart'
      ]
    );

    const cart: any = await client.callTool({
      name: 'view_cart',
      arguments: {}
    });

    assert.deepEqual(cart.structuredContent.items, []);
  });

  await t.test('14 invalid inputs are 4xx, never 500', async () => {
    const a = await tok();

    for (const [n, args, want] of [
      ['add_to_cart', { dish_id: cheap.id, quantity: 1e9 }, 400],
      ['add_to_cart', { dish_id: cheap.id, quantity: 'two' }, 400],
      ['add_to_cart', {}, 400],
      ['add_to_cart', { dish_id: 'nope', quantity: 1 }, 404],
      ['get_menu', { restaurant_id: 'R999' }, 404],
      ['get_menu', {}, 400],
      ['track_order', { order_id: "1' or '1'='1" }, 404],
      ['search_restaurants', { max_price: -5 }, 400],
      ['nope', {}, 404]
    ] as const) {
      assert.equal(
        (await tool(n, a, args))[0],
        want,
        `${n} ${JSON.stringify(args)}`
      );
    }

    assert.equal(
      (await fetch(`${base}/api/tools/view_cart`, {
        method: 'POST',
        body: '{bad',
        headers: { authorization: `Bearer ${a}` }
      })).status,
      400
    );
  });

  await t.test('15 concurrent changes stay consistent', async () => {
    const a = await tok();

    const small = [...open]
      .filter(d => !d.allergens.length)
      .sort((x, y) => x.price - y.price)[0];

    const n = Math.min(10, Math.floor(1800 / small.price));

    assert.ok(n >= 3);

    await Promise.all(
      Array.from({ length: n }, () =>
        tool('add_to_cart', a, { dish_id: small.id })
      )
    );

    assert.equal(
      (await tool('view_cart', a))[1].items[0].quantity,
      n
    );

    const id = (await tool('preview_order', a))[1].confirmation_id;

    const codes = (
      await Promise.all(
        Array.from({ length: 5 }, () =>
          tool('place_order', a, { confirmation_id: id })
        )
      )
    ).map(r => r[0]);

    assert.equal(
      codes.filter(c => c === 200).length,
      1,
      `exactly one order: ${codes}`
    );

    assert.equal(
      (await send('/api/orders', a))[1].length,
      1
    );
  });
});
