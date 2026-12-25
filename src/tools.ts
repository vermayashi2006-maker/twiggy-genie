import { z } from 'zod';
import * as c from './commerce.ts';
import type { Db } from './db.ts';

const s = z.string().max(100), n = z.number(), id = { order_id: s };
const order = { order_id: s, status: z.string(), total: n, address: z.string(), eta_minutes: n };
const cart = { restaurant_id: z.string().nullable(), items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: n, unit_price: n, allergens: z.array(z.string()) })),
  subtotal: n, delivery_fee: n, total: n, eta_minutes: n, address: z.string(), over_budget: z.boolean() };

type Tool = { description: string; input: z.ZodRawShape; output: z.ZodRawShape; run: (db: Db, uid: string, a: any) => Promise<any> };
export const tools: Record<string, Tool> = {
  search_restaurants: { description: 'Search open restaurants in the user’s saved city. The user’s diet, allergens and budget are automatically enforced. Use query only for a requested dish, restaurant or food keyword. Use cuisine only for a real cuisine such as Indian, Chinese or Italian. Never pass veg, vegetarian, jain or nonveg as cuisine or query.',
    input: { query: s.optional(), cuisine: s.optional(), max_price: n.positive().optional(), min_rating: n.min(0).max(5).optional(), max_eta: n.positive().optional() },
    output: { restaurants: z.array(z.object({ id: z.string(), name: z.string(), cuisine: z.string(), rating: n, eta_minutes: n, min_price: n })) }, run: c.search },
  get_menu: { description: 'Dishes safe for this user at one restaurant.', input: { restaurant_id: s },
    output: { restaurant_id: z.string(), name: z.string(), is_open: z.boolean(), dishes: z.array(z.object({ id: z.string(), name: z.string(), price: n,
      veg_type: z.string(), jain_friendly: z.boolean(), spice_level: n, allergens: z.array(z.string()), eta_minutes: n })) },
    run: (db, u, a) => c.menu(db, u, a.restaurant_id) },
  add_to_cart: { description: 'Add a dish. A negative quantity removes units.', input: { dish_id: s, quantity: n.int().min(-50).max(50).default(1) }, output: cart,
    run: (db, u, a) => c.add(db, u, a.dish_id, a.quantity) },
  view_cart: { description: 'Show the cart.', input: {}, output: cart, run: c.view },
  preview_order: { description: 'Validate the cart and issue a 5-minute confirmation_id. Show the result to the user and wait for a yes.', input: {},
    output: { ...cart, confirmation_id: z.string(), requires_high_value_confirmation: z.boolean() }, run: c.preview },
  place_order: { description: 'Place the order only after the user explicitly approved the preview.',
    input: { confirmation_id: s }, output: order,
    run: (db, u, a) => c.place(db, u, a.confirmation_id) },
  track_order: { description: 'Order status.', input: id, output: order, run: (db, u, a) => c.track(db, u, a.order_id) },
  cancel_order: { description: 'Cancel an order before preparation.', input: id, output: order, run: (db, u, a) => c.cancel(db, u, a.order_id) },
};
