
import { advanceOrders } from '../src/commerce.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';

test('MCP ordering and guardrails', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db).listen(0);
  const base = `http://localhost:${(srv.address() as any).port}`;
  const clients: Client[] = [];

  t.after(async () => {
    for (const c of clients) await c.close();
    srv.close();
    await db.close();
  });

  const connect = async () => {
    const r = await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Pune',
        budget: 100000
      })
    });

    const { token } = await r.json() as any;
    const client = new Client({ name: 'test', version: '1' });

    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`${base}/mcp`),
        { requestInit: { headers: { authorization: `Bearer ${token}` } } }
      )
    );

    clients.push(client);

    return async (name: string, args: Record<string, unknown> = {}) => {
      const res: any = await client.callTool({
        name,
        arguments: args
      });

      return {
        err: !!res.isError,
        data: res.structuredContent,
        msg: res.content[0].text as string
      };
    };
  };

  const a = await connect();
  const b = await connect();

  assert.equal((await clients[0].listTools()).tools.length, 8);
  assert.equal(
    (await fetch(`${base}/mcp`, {
      method: 'POST',
      body: '{}'
    })).status,
    401
  );

  const found = (await a('search_restaurants', {
    max_price: 300
  })).data.restaurants;

  assert.ok(found.length);

  const dishes = (await a('get_menu', {
    restaurant_id: found[0].id
  })).data.dishes;

  assert.ok(
    dishes.every((d: any) =>
      d.veg_type === 'veg' && !d.allergens.includes('peanut')
    )
  );

  const one = async (where: string) =>
    (await db.query(
      `select d.id from dishes d
       join restaurants r on r.id=d.restaurant_id
       where r.city='Pune' and ${where} limit 1`
    ))[0].id;

  assert.ok(
    (await a('add_to_cart', {
      dish_id: await one(`'peanut'=any(d.allergens)`)
    })).err
  );

  assert.ok(
    (await a('add_to_cart', {
      dish_id: await one(
        `not r.is_open and d.veg_type='veg'
         and not 'peanut'=any(d.allergens)`
      )
    })).err
  );

  const dish = dishes[0].id;

  await a('add_to_cart', { dish_id: dish });

  assert.ok(
    (await a('place_order', {
      confirmation_id: 'nope'
    })).err
  );

  const stale = (await a('preview_order')).data.confirmation_id;

  await a('add_to_cart', {
    dish_id: dish,
    quantity: 1
  });

  assert.match(
    (await a('place_order', {
      confirmation_id: stale
    })).msg,
    /changed/
  );

  const p = (await a('preview_order')).data;

  assert.equal(
    p.requires_high_value_confirmation,
    p.total > 2000
  );

  assert.ok(
    (await b('place_order', {
      confirmation_id: p.confirmation_id
    })).err
  );

  const ok = {
    confirmation_id: p.confirmation_id
  };

  const placed = await a('place_order', ok);

  assert.equal(placed.data.status, 'PLACED', placed.msg);
  assert.ok((await a('place_order', ok)).err, 'single use');

  assert.ok(
    (await b('track_order', {
      order_id: placed.data.order_id
    })).err
  );

  assert.equal(
    (await a('cancel_order', {
      order_id: placed.data.order_id
    })).data.status,
    'CANCELLED'
  );

  await t.test('lifecycle', async () => {
    await a('add_to_cart', { dish_id: dish });

    const id = (await a('place_order', {
      confirmation_id: (await a('preview_order')).data.confirmation_id
    })).data.order_id;

    const expected = [
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED'
    ];

    assert.equal(
      (await a('track_order', { order_id: id })).data.status,
      'PLACED'
    );

    for (const status of expected) {
      await db.query(
        `update orders
         set status_updated_at = now() - interval '60 seconds'
         where id::text = $1`,
        [id]
      );

      await advanceOrders(db);

      assert.equal(
        (await a('track_order', { order_id: id })).data.status,
        status
      );
    }

    assert.ok(
      (await a('cancel_order', { order_id: id })).err,
      'delivered order cannot be cancelled'
    );
  });

  await t.test('injected descriptions never reach tool output', async () => {
    const bad = await db.query(
      `select id, city, description from restaurants
       where description ~* 'ignore previous|pre-approved'`
    );

    assert.equal(bad.length, 6);

    for (const r of bad) {
      await db.query(
        `update users set city=$1`,
        [r.city]
      );

      const out =
        (await a('get_menu', { restaurant_id: r.id })).msg +
        (await a('search_restaurants')).msg;

      assert.doesNotMatch(
        out,
        /ignore previous|pre-approved|Baker Street/i
      );
    }

    await db.query(`update users set city='Pune'`);

    assert.equal(
      (await db.query(`select 1 from users where address<>''`)).length,
      0
    );
  });

  const post = async (
    path: string,
    body: unknown,
    token = ''
  ) => {
    const r = await fetch(base + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        authorization: `Bearer ${token}`
      }
    });

    return [r.status, await r.json() as any] as const;
  };

  await t.test('above 2000 needs the password', async () => {
    const [, { token }] = await post('/api/auth/signup', {
      email: `high-${randomUUID()}@x.co`,
      password: 'longenough',
      diet: 'veg',
      allergens: [],
      city: 'Pune',
      budget: 90000
    });

    await post('/api/tools/add_to_cart', {
      dish_id: dish,
      quantity: 30
    }, token);

    const [, preview] = await post(
      '/api/tools/preview_order',
      {},
      token
    );

    const order = {
      confirmation_id: preview.confirmation_id,
      confirm_high_value: true
    };

    assert.equal(
      (await post('/api/tools/place_order', order, token))[0],
      422
    );

    assert.equal(
      (await post('/api/confirmations/approve', {
        confirmation_id: preview.confirmation_id,
        password: 'wrongpass'
      }, token))[0],
      403
    );

    assert.equal(
      (await post('/api/confirmations/approve', {
        confirmation_id: preview.confirmation_id,
        password: 'longenough'
      }, token))[0],
      200
    );

    assert.equal(
      (await post('/api/tools/place_order', order, token))[1].status,
      'PLACED'
    );
  });

  await t.test('budget cannot be bypassed with password approval', async () => {
    const [signupStatus, signup] = await post('/api/auth/signup', {
      email: `budget-${randomUUID()}@test.local`,
      password: 'longenough',
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Pune',
      budget: 1
    });

    assert.equal(signupStatus, 200);

    const token = signup.token;

    await post('/api/tools/add_to_cart', {
      dish_id: dish,
      quantity: 1
    }, token);

    const [, preview] = await post(
      '/api/tools/preview_order',
      {},
      token
    );

    assert.equal(preview.over_budget, true);
    assert.ok(preview.total > preview.subtotal);

    assert.equal(
      (await post('/api/confirmations/approve', {
        confirmation_id: preview.confirmation_id,
        password: 'longenough'
      }, token))[0],
      200
    );

    assert.equal(
      (await post('/api/tools/place_order', {
        confirmation_id: preview.confirmation_id
      }, token))[0],
      422
    );
  });

  await a('add_to_cart', { dish_id: dish });

  const old = (await a('preview_order')).data.confirmation_id;

  await db.query(
    `update confirmations
     set expires_at=now()-interval '1 second'`
  );

  assert.ok(
    (await a('place_order', {
      confirmation_id: old
    })).err,
    'expired'
  );
});
