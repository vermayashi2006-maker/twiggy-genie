import type { Db } from './db.ts';
import { fee, preferences, travel, user } from './commerce.ts';
import { violations } from './safety.ts';

const MEALS: Record<string, { label: string; words: string[] }> = {
  breakfast: { label: 'breakfast', words: ['dosa', 'idli', 'poha', 'upma', 'paratha', 'vada', 'uttapam', 'omelette', 'toast', 'chai'] },
  lunch: { label: 'lunch', words: ['thali', 'biryani', 'rice', 'curry', 'dal', 'roti', 'combo', 'paneer'] },
  snacks: { label: 'evening snacks', words: ['samosa', 'chaat', 'pakora', 'sandwich', 'roll', 'momo', 'tikki', 'puff', 'fries', 'kebab'] },
  dinner: { label: 'dinner', words: ['biryani', 'curry', 'naan', 'dal', 'roti', 'paneer', 'tikka', 'masala', 'thali'] },
  late: { label: 'a late-night bite', words: ['roll', 'sandwich', 'noodles', 'maggi', 'fries', 'dessert', 'ice'] },
};
const COLD = ['lassi', 'shake', 'ice', 'kulfi', 'falooda', 'juice', 'cold', 'smoothie'], HOT = ['soup', 'chai', 'tea', 'coffee', 'pakora', 'maggi', 'ramen', 'momo'];

export const mealAt = (now: Date) => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(now)) % 24;
  return h >= 23 || h < 5 ? 'late' : h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snacks' : 'dinner';
};
const has = (text: string, words: string[]) => words.some(w => text.includes(w));
const tokens = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !['like', 'love', 'want', 'prefer', 'food', 'dishes', 'always', 'really'].includes(w));

/** Real weather only when WEATHER_API_KEY (OpenWeatherMap) is set. Any failure means no weather, never a guess. */
async function weatherFor(city: string): Promise<{ temp: number; rain: boolean } | null> {
  const key = process.env.WEATHER_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch(`https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)},IN&units=metric&appid=${key}`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const w: any = await r.json();
    return typeof w.main?.temp === 'number' ? { temp: w.main.temp, rain: (w.weather ?? []).some((x: any) => /rain|drizzle|thunder/i.test(x.main)) } : null;
  } catch { return null; }
}

export async function recommend(db: Db, uid: string, now = new Date()) {
  const u = await user(db, uid), minutes = await travel(db, u), meal = mealAt(now), prefs = await preferences(db, uid);
  const dislikes = prefs.filter((p: any) => /dislike|hate|avoid|don'?t like|nahi pasand/i.test(p.text)).flatMap((p: any) => tokens(p.text));
  const likes = prefs.filter((p: any) => !/dislike|hate|avoid|don'?t like|nahi pasand/i.test(p.text));
  const past = await db.query('select items from orders where user_id=$1 and cancelled_at is null', [uid]);
  const boughtDish = new Set(past.flatMap((o: any) => o.items.map((i: any) => i.dish_id))), cuisineCount = new Map<string, number>();
  const rows = await db.query(`select d.*, r.name rname, r.cuisine, r.rating rrating, r.lat, r.lng from dishes d join restaurants r on r.id=d.restaurant_id where r.is_open and lower(r.city)=lower($1)`, [u.city]);
  for (const o of past) for (const i of o.items) { const c = rows.find(d => d.id === i.dish_id)?.cuisine; if (c) cuisineCount.set(c, (cuisineCount.get(c) ?? 0) + 1); }
  const weather = await weatherFor(u.city), hot = weather && weather.temp >= 32, cool = weather && (weather.temp <= 18 || weather.rain);

  const scored = rows.filter(d => !violations(u, d).length && d.price + fee(d.price) <= u.budget).flatMap(d => {
    const text = `${d.name} ${d.cuisine}`.toLowerCase();
    if (dislikes.some(w => text.includes(w))) return [];
    const why: string[] = [`Matches your ${u.diet === 'nonveg' ? 'non-veg' : u.diet} diet${u.allergens.length ? ' and avoids your listed allergens' : ''}`, `Within your ₹${u.budget} budget`];
    let score = d.rrating * 10 - d.price / 100;
    if (has(text, MEALS[meal].words)) { score += 30; why.push(`Good for ${MEALS[meal].label}`); }
    const liked = likes.find((p: any) => tokens(p.text).some(w => text.includes(w)));
    if (liked) { score += 15; why.push(`Matches your saved preference: "${liked.text}"`); }
    if (boughtDish.has(d.id)) { score += 12; why.push('You ordered this before'); }
    else if (cuisineCount.has(d.cuisine)) { score += 6; why.push(`You have ordered ${d.cuisine} before`); }
    if (hot && has(text, COLD)) { score += 10; why.push(`It is ${Math.round(weather!.temp)}°C in ${u.city}, so something cool`); }
    if (cool && has(text, HOT)) { score += 10; why.push(`${weather!.rain ? 'It is raining' : `It is ${Math.round(weather!.temp)}°C`} in ${u.city}, so something warm`); }
    why.push(`Rated ${d.rrating} · about ${d.prep_minutes + minutes(d)} min`);
    return [{ score, item: { dish_id: d.id, name: d.name, price: d.price, restaurant_id: d.restaurant_id, restaurant: d.rname as string, cuisine: d.cuisine as string, spice_level: d.spice_level, allergens: d.allergens, reasons: why } }];
  }).sort((a, b) => b.score - a.score);
  // Spread the list: at most 2 per restaurant and 2 per dish name (sizes such as "(Combo)" count as the same dish).
  const perRestaurant = new Map<string, number>(), perDish = new Map<string, number>(), items = [];
  for (const s of scored) {
    const base = s.item.name.replace(/\s*\(.*\)$/, '').toLowerCase(), n = perRestaurant.get(s.item.restaurant_id) ?? 0, m = perDish.get(base) ?? 0;
    if (n < 2 && m < 2) { perRestaurant.set(s.item.restaurant_id, n + 1); perDish.set(base, m + 1); items.push(s.item); }
    if (items.length === 10) break;
  }
  return { meal: MEALS[meal].label, weather: weather ? { used: true, temp_c: weather.temp, rain: weather.rain } : { used: false, note: process.env.WEATHER_API_KEY ? 'Weather service unavailable; recommendations ignore weather.' : 'No weather service configured; recommendations ignore weather.' }, items };
}
