import { createHash, randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { violations } from './safety.ts';

export const fee = (subtotal: number) => {
  const free = Number(process.env.FREE_DELIVERY_ABOVE ?? 0);
  return free > 0 && subtotal >= free ? 0 : Number(process.env.DELIVERY_FEE ?? 30);
};
export const HIGH_VALUE = 2000, STEP = () => Number(process.env.SIM_STEP_SECONDS ?? 30);
const STATUS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const fail = (msg: string, status = 422): never => { throw new HttpError(status, msg); };
const RANK = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 } as Record<string, number>;
/** Profile tightened by limits the person stated in chat. Every tool reads the user through this. */
export async function user(db: Db, id: string) {
  const [u] = await db.query('select * from users where id=$1', [id]);
  if (!u) fail('unauthorized', 401);
  const [k] = await db.query('select * from constraints where user_id=$1', [id]);
  if (!k) return u;
  return { ...u, allergens: [...new Set([...u.allergens, ...k.allergens])], diet: k.diet && RANK[k.diet] > RANK[u.diet] ? k.diet : u.diet,
    budget: Math.min(u.budget, k.budget ?? u.budget) };
}
// Serialises one user's cart changes. Valid for a single server instance.
const queues = new Map<string, Promise<unknown>>();
export function locked<T>(uid: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(uid) ?? Promise.resolve()).then(work, work);
  queues.set(uid, next.catch(() => {}));
  return next;
}

/** Saved coordinates, else the city's mean restaurant position. Straight line at 20 km/h. */
export async function travel(db: Db, u: { city: string; lat: number | null; lng: number | null }) {
  const [mean] = await db.query('select avg(lat) lat, avg(lng) lng from restaurants where lower(city)=lower($1)', [u.city]);
  const c = u.lat != null && mean.lat != null ? u : mean;
  return (r: { lat: number; lng: number }) => c.lat == null ? fail('city not served') :
    Math.ceil(Math.hypot(r.lat - c.lat, (r.lng - c.lng) * Math.cos(c.lat * Math.PI / 180)) * 111 * 3);
}

export async function search(db: Db, uid: string, f: { query?: string; cuisine?: string; max_price?: number; min_rating?: number; max_eta?: number }) {
  const u = await user(db, uid), minutes = await travel(db, u);
  const rows = await db.query(`select d.*, r.name rname, r.cuisine, r.rating rrating, r.lat, r.lng from dishes d join restaurants r on r.id=d.restaurant_id
    where r.is_open and lower(r.city)=lower($1)`, [u.city]);
  const q = f.query?.toLowerCase(), out = new Map<string, any>();
  for (const d of rows) {
    const eta = d.prep_minutes + minutes(d);
    if (violations(u, d).length || (f.cuisine && d.cuisine.toLowerCase() !== f.cuisine.toLowerCase()) ||
  (q && !`${d.name} ${d.rname} ${d.cuisine}`.toLowerCase().includes(q)) ||
  (f.max_price !== undefined && d.price > f.max_price) ||
  (f.min_rating !== undefined && d.rrating < f.min_rating) ||
  (f.max_eta !== undefined && eta > f.max_eta)) continue;
    const r = out.get(d.restaurant_id) ?? { id: d.restaurant_id, name: d.rname, cuisine: d.cuisine, rating: d.rrating, eta_minutes: eta, min_price: d.price };
    r.eta_minutes = Math.min(r.eta_minutes, eta); r.min_price = Math.min(r.min_price, d.price);
    out.set(r.id, r);
  }
  return { restaurants: [...out.values()].sort((a, b) => b.rating - a.rating).slice(0, 20) };
}

export async function menu(db: Db, uid: string, restaurant_id: string) {
  const u = await user(db, uid);
  const [r] = await db.query('select * from restaurants where id=$1', [restaurant_id]);
  if (!r) fail('restaurant not found', 404);
  const travelMinutes = (await travel(db, u));
  const restaurantTravelMinutes = travelMinutes(r);
  const dishes = await db.query('select * from dishes where restaurant_id=$1 order by id', [restaurant_id]);
  return { restaurant_id, name: r.name as string, is_open: r.is_open as boolean,
    dishes: dishes.filter(d => !violations(u, d).length).map(d => ({ id: d.id, name: d.name, price: d.price, veg_type: d.veg_type,
      jain_friendly: d.jain_friendly, spice_level: d.spice_level, allergens: d.allergens, eta_minutes: d.prep_minutes + restaurantTravelMinutes})) };
}

const cartRows = (db: Db, uid: string) => db.query(`select d.*, c.qty, r.is_open, r.city, r.lat, r.lng from cart_items c
  join dishes d on d.id=c.dish_id join restaurants r on r.id=d.restaurant_id where c.user_id=$1 order by d.id`, [uid]);

export async function view(db: Db, uid: string) {
  const u = await user(db, uid), rows = await cartRows(db, uid), minutes = rows.length ? await travel(db, u) : null;
  const items = rows.map(d => ({ dish_id: d.id, name: d.name, quantity: d.qty, unit_price: d.price, allergens: d.allergens }));
  const subtotal = rows.reduce((s, d) => s + d.price * d.qty, 0), delivery_fee = rows.length ? fee(subtotal) : 0, total = subtotal + delivery_fee;
  return { restaurant_id: (rows[0]?.restaurant_id ?? null) as string | null, items, subtotal, delivery_fee, total,
    eta_minutes: rows.length ? Math.max(...rows.map(d => d.prep_minutes + minutes!(d))) : 0,
    address: (u.address || `${u.city} city centre`) as string, over_budget: total > u.budget };
}

/** Positive quantity adds, negative removes. */
export const add = (db: Db, uid: string, dish_id: string, quantity: number) => locked(uid, () => addNow(db, uid, dish_id, quantity));
async function addNow(db: Db, uid: string, dish_id: string, quantity: number) {
  const u = await user(db, uid);
  const [d] = await db.query('select d.*, r.is_open, r.city from dishes d join restaurants r on r.id=d.restaurant_id where d.id=$1', [dish_id]);
  if (!d) fail('dish not found', 404);
  const rows = await cartRows(db, uid);
  const qty = (rows.find(x => x.id === dish_id)?.qty ?? 0) + quantity;
  if (qty <= 0) await db.query('delete from cart_items where user_id=$1 and dish_id=$2', [uid, dish_id]);
  else {
    const bad = violations(u, d);
    if (bad.length) fail(`unsafe dish: ${bad.join(', ')}`);
    if (!d.is_open) fail('restaurant is closed');
    if (d.city.toLowerCase() !== u.city.toLowerCase()) fail('restaurant does not deliver to your city');
    if (rows.some(x => x.restaurant_id !== d.restaurant_id)) fail('cart holds another restaurant; remove those items first');
    if (qty > 50) fail('quantity limit is 50');
    await db.query('insert into cart_items values($1,$2,$3) on conflict (user_id,dish_id) do update set qty=excluded.qty', [uid, dish_id, qty]);
  }
  return view(db, uid);
}

/** Revalidates everything and hashes what the user is being asked to approve. */
async function checked(db: Db, uid: string) {
  const u = await user(db, uid), rows = await cartRows(db, uid), cart = await view(db, uid);
  if (!rows.length) fail('cart is empty');
  for (const d of rows) {
    const bad = violations(u, d);
    if (bad.length) fail(`unsafe dish ${d.id}: ${bad.join(', ')}`);
    if (!d.is_open) fail('restaurant is closed');
    if (d.city.toLowerCase() !== u.city.toLowerCase() || d.restaurant_id !== cart.restaurant_id) fail('invalid cart');
  }
  const snapshot = createHash('sha256').update(JSON.stringify([cart.items, cart.total, cart.address, u.lat, u.lng, u.diet, u.allergens, u.budget])).digest('hex');
  return { cart, snapshot };
}

export async function preview(db: Db, uid: string) {
  const { cart, snapshot } = await checked(db, uid), id = randomUUID();
  await db.query(`insert into confirmations(id,user_id,snapshot,expires_at) values($1,$2,$3,now()+interval '5 minutes')`, [id, uid, snapshot]);
  return { ...cart, confirmation_id: id, requires_high_value_confirmation: cart.total > HIGH_VALUE };
}

export function place(db: Db, uid: string, confirmation_id: string) {
  return locked(uid, () => placeNow(db, uid, confirmation_id));
}
async function placeNow(db: Db, uid: string, confirmation_id: string) {
  const [c] = await db.query('select * from confirmations where id::text=$1 and user_id=$2 and used_at is null and expires_at>now()', [confirmation_id, uid]);
  if (!c) fail('invalid or expired confirmation_id; call preview_order');
  const { cart, snapshot } = await checked(db, uid);
  if (snapshot !== c.snapshot) fail('cart or profile changed; call preview_order again');
  if (cart.over_budget) fail('cart total exceeds your budget including delivery fee; reduce the cart or update your budget in Settings');
  if (cart.total > HIGH_VALUE && !c.approved_at) fail('total is above ₹2000: the user must approve this confirmation_id with their password in the app');
  const id = randomUUID();
  // One statement, so a confirmation can be consumed only once.
  const made = await db.query(`with c as (update confirmations set used_at=now() where id=$1 and used_at is null returning user_id),
    d as (delete from cart_items where user_id in (select user_id from c))
    insert into orders(id,user_id,restaurant_id,items,total,address,eta_minutes) select $2,user_id,$3,$4::jsonb,$5,$6,$7 from c returning id`,
    [c.id, id, cart.restaurant_id, JSON.stringify(cart.items), cart.total, cart.address, cart.eta_minutes]);
  if (!made.length) fail('confirmation already used');
  return track(db, uid, id);
}

export async function track(db: Db, uid: string, order_id: string) {
  const [o] = await db.query(
    'select * from orders where id::text=$1 and user_id=$2',
    [order_id, uid]
  );

  if (!o) fail('order not found', 404);

  const status = o.cancelled_at ? 'CANCELLED' : o.status;

  return {
    order_id: o.id as string,
    status: status as string,
    total: o.total as number,
    address: o.address as string,
    eta_minutes: o.eta_minutes as number
  };
}

/** Advances each active order by one lifecycle step when its interval expires. */
export async function advanceOrders(db: Db) {
  return db.query(
    `update orders
     set status = case status
       when 'PLACED' then 'ACCEPTED'
       when 'ACCEPTED' then 'PREPARING'
       when 'PREPARING' then 'OUT_FOR_DELIVERY'
       when 'OUT_FOR_DELIVERY' then 'DELIVERED'
     end,
     status_updated_at = now()
     where cancelled_at is null
       and status in ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
       and status_updated_at <= now() - ($1::int * interval '1 second')
     returning id, status`,
    [STEP()]
  );
}

export async function cancel(db: Db, uid: string, order_id: string) {
  const o = await track(db, uid, order_id);
  if (!['PLACED', 'ACCEPTED'].includes(o.status)) fail(`cannot cancel an order that is ${o.status}`);
  await db.query('update orders set cancelled_at=now() where id::text=$1 and user_id=$2', [order_id, uid]);
  return track(db, uid, order_id);
}

/** Human step for high-value orders. Needs the password, which agents and MCP clients never receive. */
export async function approve(db: Db, uid: string, confirmation_id: string) {
  const made = await db.query('update confirmations set approved_at=now() where id::text=$1 and user_id=$2 and used_at is null and expires_at>now() returning id', [confirmation_id, uid]);
  if (!made.length) fail('invalid or expired confirmation_id');
  return { approved: true };
}

export async function orders(db: Db, uid: string) {
  const rows = await db.query('select id, items, created_at, restaurant_id from orders where user_id=$1 order by created_at desc limit 50', [uid]);
  return Promise.all(rows.map(async o => ({ ...await track(db, uid, o.id), items: o.items, created_at: o.created_at, restaurant_id: o.restaurant_id })));
}

export async function favourites(db: Db, uid: string, restaurant_id?: string, on?: boolean) {
  if (restaurant_id) {
    if (on) await db.query('insert into favourites select $1, id from restaurants where id=$2 on conflict do nothing', [uid, restaurant_id]);
    else await db.query('delete from favourites where user_id=$1 and restaurant_id=$2', [uid, restaurant_id]);
  }
  return db.query('select r.id, r.name, r.cuisine, r.rating from favourites f join restaurants r on r.id=f.restaurant_id where f.user_id=$1 order by r.name', [uid]);
}

/** Dish-level search. Same safety rules and open/city filters as restaurant search. */
export async function searchDishes(db: Db, uid: string, f: { q?: string; cuisine?: string; max_price?: number }) {
  const u = await user(db, uid), minutes = await travel(db, u);
  const rows = await db.query(`select d.*, r.name rname, r.cuisine, r.lat, r.lng from dishes d join restaurants r on r.id=d.restaurant_id
    where r.is_open and lower(r.city)=lower($1) and ($2::text is null or d.name ilike '%'||$2||'%') and ($3::text is null or lower(r.cuisine)=lower($3))
    and ($4::int is null or d.price<=$4) order by d.rating desc, d.id limit 400`, [u.city, f.q ?? null, f.cuisine ?? null, f.max_price ?? null]);
  return rows.filter(d => !violations(u, d).length).slice(0, 30).map(d => ({ id: d.id, name: d.name, price: d.price, restaurant_id: d.restaurant_id,
    restaurant: d.rname as string, veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level, allergens: d.allergens, eta_minutes: d.prep_minutes + minutes(d) }));
}

/** Preferences the person chose to save. They shape suggestions, never permission to order. */
export async function preferences(db: Db, uid: string, op: { add?: string; remove?: string } = {}) {
  if (op.add !== undefined) {
    const text = op.add.replace(/[\u0000-\u001f]/g, ' ').trim();
    if (!text || text.length > 100) fail('preference must be 1-100 characters', 400);
    const [n] = await db.query('select count(*)::int n from preferences where user_id=$1', [uid]);
    if (n.n >= 30) fail('preference limit is 30', 400);
    await db.query('insert into preferences(id,user_id,text) values($1,$2,$3)', [randomUUID(), uid, text]);
  }
  if (op.remove) await db.query('delete from preferences where id::text=$1 and user_id=$2', [op.remove, uid]);
  return db.query('select id, text from preferences where user_id=$1 order by created_at', [uid]);
}

/** Events come from real order state, newest first. Nothing is stored or invented. */
export async function notifications(db: Db, uid: string) {
  const MSG: Record<string, string> = { PLACED: 'Order placed', ACCEPTED: 'Restaurant accepted your order', PREPARING: 'Your food is being prepared',
    OUT_FOR_DELIVERY: 'Your order is out for delivery', DELIVERED: 'Your order was delivered', CANCELLED: 'Your order was cancelled' };
  return (await orders(db, uid)).slice(0, 10).map(o => ({ order_id: o.order_id, status: o.status, message: MSG[o.status], created_at: o.created_at }));
}
