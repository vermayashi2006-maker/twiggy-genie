import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { violations } from './safety.ts';
import { fee, HIGH_VALUE, locked, travel, user } from './commerce.ts';

const fail = (msg: string, status = 422): never => { throw new HttpError(status, msg); };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const label = (n: unknown) => { const s = String(n ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40); return s || fail('name required', 400); };

async function member(db: Db, gid: string, uid: string) {
  const [g] = await db.query(`select g.*, m.name from groups g join group_members m on m.group_id=g.id
    where g.id::text=$1 and m.user_id=$2 and m.left_at is null`, [gid, uid]);
  return g ?? fail('group not found', 404); // same answer for outsiders and missing groups
}
const hostOnly = (g: any, uid: string) => g.host_id === uid || fail('only the host can do this', 403);

export async function create(db: Db, uid: string, restaurant_id: string, name: string) {
  const u = await user(db, uid), [r] = await db.query('select * from restaurants where id=$1', [restaurant_id]);
  if (!r) fail('restaurant not found', 404);
  if (!r.is_open) fail('restaurant is closed');
  if (r.city.toLowerCase() !== u.city.toLowerCase()) fail('restaurant does not deliver to your city');
  const id = randomUUID(), token = randomBytes(24).toString('base64url');
  await db.query(`insert into groups(id,host_id,restaurant_id,invite_hash,expires_at) values($1,$2,$3,$4,now()+interval '2 hours')`, [id, uid, restaurant_id, sha(token)]);
  await db.query('insert into group_members(group_id,user_id,name) values($1,$2,$3)', [id, uid, label(name)]);
  return { group_id: id, invite_token: token };
}

export async function join(db: Db, uid: string, token: string, name: string) {
  const [g] = await db.query(`select g.*, r.city, r.is_open from groups g join restaurants r on r.id=g.restaurant_id where invite_hash=$1 and status='open' and expires_at>now()`, [sha(token)]);
  if (!g) fail('invitation is invalid or expired', 404);
  if ((await user(db, uid)).city.toLowerCase() !== g.city.toLowerCase()) fail('this restaurant does not deliver to your city');
  await db.query(`insert into group_members(group_id,user_id,name) values($1,$2,$3) on conflict (group_id,user_id) do update set left_at=null, name=excluded.name`, [g.id, uid, label(name)]);
  return view(db, g.id, uid);
}

async function lines(db: Db, gid: string) {
  return db.query(`select i.user_id, m.name member, d.*, i.qty from group_items i join group_members m on m.group_id=i.group_id and m.user_id=i.user_id
    join dishes d on d.id=i.dish_id where i.group_id::text=$1 and m.left_at is null order by m.name, d.id`, [gid]);
}

/** Totals. The delivery fee is split evenly over people with items; any remainder goes to the host. */
function totals(g: any, rows: any[]) {
  const people = [...new Set(rows.map(r => r.user_id))], sub = new Map<string, number>();
  for (const r of rows) sub.set(r.user_id, (sub.get(r.user_id) ?? 0) + r.price * r.qty);
  const subtotal = rows.reduce((s, r) => s + r.price * r.qty, 0), delivery_fee = rows.length ? fee(subtotal) : 0;
  const share = people.length ? Math.floor(delivery_fee / people.length) : 0;
  const owed = (uid: string) => (sub.get(uid) ?? 0) + (people.includes(uid) ? share + (uid === g.host_id ? delivery_fee - share * people.length : 0) : 0);
  return { subtotal, delivery_fee, total: subtotal + delivery_fee, people, owed, sub };
}

export async function view(db: Db, gid: string, uid: string) {
  const g = await member(db, gid, uid), rows = await lines(db, gid), t = totals(g, rows);
  const members = await db.query('select user_id, name from group_members where group_id::text=$1 and left_at is null order by name', [gid]);
  return { id: g.id as string, restaurant_id: g.restaurant_id as string, status: g.status as string, expires_at: g.expires_at, is_host: g.host_id === uid,
    members: members.map(m => ({ name: m.name as string, is_you: m.user_id === uid, is_host: m.user_id === g.host_id,
      items: rows.filter(r => r.user_id === m.user_id).map(r => ({ dish_id: r.id, name: r.name, quantity: r.qty, unit_price: r.price })), subtotal: t.sub.get(m.user_id) ?? 0, owes: t.owed(m.user_id) })),
    subtotal: t.subtotal, delivery_fee: t.delivery_fee, total: t.total };
}

export const setItem = (db: Db, uid: string, gid: string, dish_id: string, quantity: number) => locked(gid, async () => {
  const g = await member(db, gid, uid);
  if (g.status !== 'open' || new Date(g.expires_at) <= new Date()) fail('group is closed');
  const [d] = await db.query('select d.*, r.is_open from dishes d join restaurants r on r.id=d.restaurant_id where d.id=$1', [dish_id]);
  if (!d || d.restaurant_id !== g.restaurant_id) fail('dish is not on this restaurant\'s menu', 404);
  const [cur] = await db.query('select qty from group_items where group_id::text=$1 and user_id=$2 and dish_id=$3', [gid, uid, dish_id]);
  const qty = (cur?.qty ?? 0) + quantity;
  if (qty <= 0) await db.query('delete from group_items where group_id::text=$1 and user_id=$2 and dish_id=$3', [gid, uid, dish_id]);
  else {
    const bad = violations(await user(db, uid), d); // each person is checked against their own limits
    if (bad.length) fail(`unsafe dish: ${bad.join(', ')}`);
    if (!d.is_open) fail('restaurant is closed');
    if (qty > 20) fail('quantity limit is 20');
    await db.query('insert into group_items values($1,$2,$3,$4) on conflict (group_id,user_id,dish_id) do update set qty=excluded.qty', [g.id, uid, dish_id, qty]);
  }
  return view(db, gid, uid);
});

export async function leave(db: Db, uid: string, gid: string) {
  const g = await member(db, gid, uid);
  if (g.host_id === uid) fail('the host must close the group instead');
  await db.query('delete from group_items where group_id::text=$1 and user_id=$2', [gid, uid]);
  await db.query('update group_members set left_at=now() where group_id::text=$1 and user_id=$2', [gid, uid]);
  return { ok: true };
}

export async function close(db: Db, uid: string, gid: string) {
  hostOnly(await member(db, gid, uid), uid);
  await db.query(`update groups set status='closed' where id::text=$1 and status='open'`, [gid]);
  return view(db, gid, uid);
}

/** Revalidates every person's items against that person's own limits and the restaurant state. */
async function checked(db: Db, g: any) {
  const rows = await lines(db, g.id), [r] = await db.query('select * from restaurants where id=$1', [g.restaurant_id]);
  if (!rows.length) fail('the group cart is empty');
  if (!r.is_open) fail('restaurant is closed');
  let needsApproval = false;
  const t = totals(g, rows);
  for (const p of t.people) {
    const u = await user(db, p);
    for (const d of rows.filter(x => x.user_id === p)) { const bad = violations(u, d); if (bad.length) fail(`unsafe dish for ${d.member}: ${bad.join(', ')}`); }
    if (t.owed(p) > u.budget) needsApproval = true;
  }
  const host = await user(db, g.host_id), address = host.address || `${host.city} city centre`;
  const items = rows.map(x => ({ dish_id: x.id, name: x.name, quantity: x.qty, unit_price: x.price, allergens: x.allergens, ordered_by: x.member }));
  const snapshot = sha(JSON.stringify([items, t.total, address, host.lat, host.lng, g.restaurant_id, await Promise.all(t.people.map(async p => { const u = await user(db, p); return [p, u.diet, u.allergens, u.budget]; }))]));
  const minutes = (await travel(db, host))(r), eta = Math.max(...rows.map(x => x.prep_minutes)) + minutes;
  return { items, total: t.total, subtotal: t.subtotal, delivery_fee: t.delivery_fee, address, eta, snapshot, needsApproval: needsApproval || t.total > HIGH_VALUE };
}

export async function preview(db: Db, uid: string, gid: string) {
  const g = await member(db, gid, uid);
  hostOnly(g, uid);
  if (g.status !== 'open') fail('group is closed');
  const c = await checked(db, g), id = randomUUID();
  await db.query(`insert into confirmations(id,user_id,snapshot,expires_at) values($1,$2,$3,now()+interval '5 minutes')`, [id, uid, c.snapshot]);
  return { items: c.items, subtotal: c.subtotal, delivery_fee: c.delivery_fee, total: c.total, address: c.address, eta_minutes: c.eta, confirmation_id: id, requires_approval: c.needsApproval };
}

export const place = (db: Db, uid: string, gid: string, confirmation_id: string) => locked(gid, async () => {
  const g = await member(db, gid, uid);
  hostOnly(g, uid);
  if (g.status !== 'open') fail('group is closed');
  const [c] = await db.query('select * from confirmations where id::text=$1 and user_id=$2 and used_at is null and expires_at>now()', [confirmation_id, uid]);
  if (!c) fail('invalid or expired confirmation_id; preview the group order again');
  const k = await checked(db, g);
  if (k.snapshot !== c.snapshot) fail('the group order changed; preview it again');
  if (k.needsApproval && !c.approved_at) fail('this total needs the host to approve the confirmation with their password');
  const id = randomUUID();
  const made = await db.query(`with c as (update confirmations set used_at=now() where id=$1 and used_at is null returning user_id),
    o as (insert into orders(id,user_id,restaurant_id,items,total,address,eta_minutes) select $2,user_id,$3,$4::jsonb,$5,$6,$7 from c returning id),
    g as (update groups set status='placed' where id::text=$8 and exists (select 1 from c))
    select id from o`, [c.id, id, g.restaurant_id, JSON.stringify(k.items), k.total, k.address, k.eta, gid]);
  if (!made.length) fail('confirmation already used');
  return { order_id: id, status: 'PLACED', total: k.total };
});
