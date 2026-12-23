import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { createServer } from '../src/server.ts';

test('group ordering with independent users', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 10000).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`;
  const call = async (path: string, token: string, body?: unknown) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { authorization: `Bearer ${token}` } });
    return [r.status, await r.json() as any] as const;
  };
  const user = async (p: object) => (await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ city: 'Pune', budget: 100000, allergens: [], diet: 'nonveg', ...p }) })).json() as any).token as string;
  const host = await user({ diet: 'veg', allergens: ['peanut'] }), friend = await user({}), stranger = await user({}), other = await user({});

  const dishes = await db.query(`select d.*, r.id rid from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Pune' and r.is_open`);
  const byRest = Map.groupBy(dishes, d => d.rid);
  const [rid, menu] = [...byRest].find(([, m]) => m.some(d => d.veg_type === 'veg' && !d.allergens.includes('peanut')) && m.some(d => d.veg_type === 'nonveg') && m.some(d => d.allergens.includes('peanut') && d.veg_type === 'veg'))!;
  const vegOk = menu.find(d => d.veg_type === 'veg' && !d.allergens.includes('peanut')), meat = menu.find(d => d.veg_type === 'nonveg'), nutty = menu.find(d => d.allergens.includes('peanut') && d.veg_type === 'veg');

  const [, made] = await call('/api/groups', host, { restaurant_id: rid, name: 'Asha' });
  const gid = made.group_id, add = (tk: string, d: any, q = 1) => call(`/api/groups/${gid}/items`, tk, { dish_id: d.id, quantity: q });
  assert.equal((await call(`/api/groups/${gid}`, friend))[0], 404, 'outsider cannot view');
  assert.equal((await call('/api/groups/join', friend, { token: 'wrong', name: 'Ravi' }))[0], 404);
  assert.equal((await add(stranger, vegOk))[0], 404, 'outsider cannot edit');

  assert.equal((await call('/api/groups/join', friend, { token: made.invite_token, name: 'Ravi' }))[0], 200);
  assert.equal((await call('/api/groups/join', friend, { token: made.invite_token, name: 'Ravi' }))[0], 200, 'join is idempotent');
  assert.equal((await add(friend, meat))[0], 200, 'non-veg friend may order meat');
  assert.equal((await add(host, meat))[0], 422, 'host diet applies to the host');
  assert.match((await add(host, nutty))[1].error, /allergen:peanut/);
  assert.equal((await add(host, vegOk, 2))[0], 200);
  const [, v] = await call(`/api/groups/${gid}`, friend);
  assert.deepEqual(v.members.map((m: any) => [m.name, m.items.length]).sort(), [['Asha', 1], ['Ravi', 1]]);
  assert.equal(v.total, v.subtotal + v.delivery_fee);
  assert.equal(v.members.reduce((s: number, m: any) => s + m.owes, 0), v.total, 'shares add up to the bill');

  assert.equal((await call(`/api/groups/${gid}/preview`, friend, {}))[0], 403, 'only host previews');
  const [, p1] = await call(`/api/groups/${gid}/preview`, host, {});
  await add(friend, meat);
  assert.match((await call(`/api/groups/${gid}/place`, host, { confirmation_id: p1.confirmation_id }))[1].error, /changed/);
  const [, p2] = await call(`/api/groups/${gid}/preview`, host, {});
  assert.equal((await call(`/api/groups/${gid}/place`, friend, { confirmation_id: p2.confirmation_id }))[0], 403);
  assert.equal((await call(`/api/groups/${gid}/place`, other, { confirmation_id: p2.confirmation_id }))[0], 404);

  await db.query(`update restaurants set is_open=false where id=$1`, [rid]);
  assert.match((await call(`/api/groups/${gid}/place`, host, { confirmation_id: p2.confirmation_id }))[1].error, /closed/);
  await db.query(`update restaurants set is_open=true where id=$1`, [rid]);
  await db.query(`update users set allergens=array['peanut','dairy'] where id=(select user_id from group_members where name='Ravi')`);
  const [stat, bad] = await call(`/api/groups/${gid}/place`, host, { confirmation_id: p2.confirmation_id });
  assert.equal(stat, 422);
  assert.match(bad.error, /changed|unsafe/, 'member restriction change invalidates preview');
  await db.query(`update users set allergens=array[]::text[] where id=(select user_id from group_members where name='Ravi')`);

  const [, p3] = await call(`/api/groups/${gid}/preview`, host, {});
  const placed = await call(`/api/groups/${gid}/place`, host, { confirmation_id: p3.confirmation_id });
  assert.equal(placed[0], 200, JSON.stringify(placed[1]));
  assert.equal((await call(`/api/groups/${gid}/place`, host, { confirmation_id: p3.confirmation_id }))[0], 422, 'no duplicate order');
  assert.equal((await db.query('select count(*)::int n from orders'))[0].n, 1);
  assert.equal((await call('/api/groups/join', other, { token: made.invite_token, name: 'Late' }))[0], 404, 'closed group rejects joins');
  assert.equal((await add(friend, meat))[0], 422, 'no edits after ordering');
});

test('group expiry, leaving and closing', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 10000).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`;
  const post = async (path: string, token: string, body: unknown = {}) => { const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }); return [r.status, await r.json() as any] as const; };
  const tok = async () => (await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ city: 'Pune', budget: 500, allergens: [], diet: 'nonveg' }) })).json() as any).token as string;
  const a = await tok(), b = await tok(), c = await tok();
  const rid = (await db.query(`select id from restaurants where city='Pune' and is_open limit 1`))[0].id;
  const [, g] = await post('/api/groups', a, { restaurant_id: rid, name: 'H' });
  assert.equal((await post('/api/groups/join', b, { token: g.invite_token, name: 'B' }))[0], 200);
  assert.equal((await post(`/api/groups/${g.group_id}/leave`, b))[0], 200);
  assert.equal((await post(`/api/groups/${g.group_id}/leave`, a))[0], 422, 'host cannot leave');
  assert.equal((await post(`/api/groups/${g.group_id}/close`, b))[0], 404, 'left member has no access');
  await db.query(`update groups set expires_at=now()-interval '1 second'`);
  assert.equal((await post('/api/groups/join', c, { token: g.invite_token, name: 'C' }))[0], 404, 'expired invitation');
  assert.equal((await post(`/api/groups/${g.group_id}/close`, a))[0], 200);
});
