const $ = s => document.querySelector(s);
// Text is always added as text nodes, so server and dataset strings cannot inject markup.
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : v !== false && v != null && e.setAttribute(k, v);
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
const token = () => sessionStorage.getItem('t');
async function raw(path, body, method = body ? 'POST' : 'GET') {
  const r = await fetch(path, { method, body: body && JSON.stringify(body), headers: token() ? { authorization: `Bearer ${token()}` } : {} });
  if (r.status === 401 && token()) { sessionStorage.clear(); render(); }
  if (!r.ok) throw new Error((await r.json()).error);
  return r;
}
const api = async (p, b) => (await raw(p, b)).json();
const tool = (name, args = {}) => api(`/api/tools/${name}`, args);
const btn = (label, fn, cls = '') => h('button', { class: cls, type: 'button', onclick: async e => {
  e.target.disabled = true;
  try { await fn(); } catch (x) { alert(x.message); }
  e.target.disabled = false;
} }, label);
const card = (...k) => h('div', { class: 'card' }, ...k);
const title = (t, sub) => [h('h1', {}, t), sub && h('small', {}, sub)];


function preview(p) {
  const pass = p.requires_high_value_confirmation &&
    h('input', { type: 'password', placeholder: 'Password to approve' });

  const box = card(
    h('h3', {}, 'Review your order'),
    lines(p),
    h('small', {}, `Deliver to: ${p.address} · about ${p.eta_minutes} min`),
    p.over_budget && h('b', {}, 'This exceeds your budget, including delivery fee.'),
    p.over_budget && h('p', {}, 'Remove items from your cart or update your budget in Settings to continue.'),
    pass,
    !p.over_budget && btn('Confirm order', async () => {
      if (pass) await api('/api/confirmations/approve', {
        confirmation_id: p.confirmation_id,
        password: pass.value
      });
      const o = await tool('place_order', {
        confirmation_id: p.confirmation_id
      });
      box.replaceChildren(
        h('b', {}, `Order placed: ${o.status}`),
        h('a', { href: '#history' }, ' Track it')
      );
      drawCart();
    }, 'go')
  );

  return box;
}

const lines = c => h('div', {}, c.items.map(i => h('div', {}, `${i.quantity} × ${i.name} — ₹${i.unit_price * i.quantity}`, i.allergens.length ? h('small', {}, `Contains: ${i.allergens.join(', ')}`) : null)),
  h('small', {}, `Subtotal ₹${c.subtotal} · Delivery ₹${c.delivery_fee}`), h('b', {}, `Total ₹${c.total}`));

async function drawCart() {
  const c = await tool('view_cart'), box = $('#cart');
  $('#count').textContent = `Cart (${c.items.reduce((s, i) => s + i.quantity, 0)})`;
  const change = (i, q) => async () => { await tool('add_to_cart', { dish_id: i.dish_id, quantity: q }); await drawCart(); };
  box.replaceChildren(btn('Close', () => { box.hidden = true; }), h('h2', {}, 'Your cart'),
    ...(c.items.length ? [...c.items.map(i => h('div', {}, i.name, ' ', btn('−', change(i, -1)), ` ${i.quantity} `, btn('+', change(i, 1)))),
      lines(c), btn('Checkout', async () => box.append(preview(await tool('preview_order'))), 'go')] : [h('p', {}, 'Your cart is empty.')]));
}

async function openMenu(id) {
  const m = await tool('get_menu', { restaurant_id: id });
  $('#main').replaceChildren(...title(m.name, m.is_open ? 'Dishes that fit your diet and allergens' : 'Closed right now'),
    h('div', { class: 'grid' }, m.dishes.map(d => card(h('img', { src: foodPhoto(d), alt: d.name, class: 'dish-photo', loading: 'lazy' }), h('b', {}, d.name), h('small', {}, `₹${d.price} · spice ${d.spice_level}/5 · ${d.eta_minutes} min · ${d.veg_type}${d.jain_friendly ? ' · Jain' : ''}`),
      h('small', {}, d.allergens.length ? `Contains: ${d.allergens.join(', ')}` : 'No listed allergens'),
      m.is_open && btn('Add', async () => { await tool('add_to_cart', { dish_id: d.id }); await drawCart(); }, 'go')))));
}
const places = (list, favs) => h('div', { class: 'grid' }, list.length ? list.map(r => {
  let on = favs.some(f => f.id === r.id);
  const heart = btn(on ? '♥ Saved' : '♡ Save', async () => { await api('/api/favourites', { restaurant_id: r.id, on: !on }); on = !on; heart.textContent = on ? '♥ Saved' : '♡ Save'; });
  return card(h('b', {}, r.name), h('small', {}, `${r.cuisine} · ★ ${r.rating}${r.eta_minutes ? ` · ${r.eta_minutes} min` : ''}`), btn('Menu', () => openMenu(r.id), 'go'), ' ', heart);
}) : h('p', {}, 'Nothing to show yet.'));

async function finder(heading) {
  const out = h('div'), q = h('input', { placeholder: 'Dish, cuisine or restaurant' }), price = h('input', { type: 'number', min: 1, placeholder: 'Max price ₹' }),
    eta = h('input', { type: 'number', min: 1, placeholder: 'Max minutes' }), rating = h('input', { type: 'number', step: 0.1, placeholder: 'Min rating' });
  const run = async cuisine => {
    const { restaurants } = await tool('search_restaurants', { query: q.value || undefined, cuisine, max_price: +price.value || undefined, max_eta: +eta.value || undefined, min_rating: +rating.value || undefined });
    out.replaceChildren(places(restaurants, await api('/api/favourites')));
  };
  await run();
  const cuisines = ['North Indian', 'South Indian', 'Chinese', 'Biryani', 'Desserts', 'Healthy', 'Seafood'];
  return [title(heading, 'Top 20 open matches in your city'), h('form', { onsubmit: e => { e.preventDefault(); run(); } }, q, price, eta, rating, h('button', { class: 'go' }, 'Search')),
    h('form', {}, cuisines.map(c => btn(c, () => run(c)))), out];
}

const foodPhoto = d => {
  const n = `${d.name || ''} ${d.restaurant || ''}`.toLowerCase();
  if (/biryani/.test(n)) return '/img/dish-biryani.jpg';
  if (/chinese|noodle|schezwan|fried rice/.test(n)) return '/img/dish-chinese.jpg';
  if (/dessert|sweet|gulab|jamun|cake/.test(n)) return '/img/dish-desserts.jpg';
  if (/seafood|fish|prawn/.test(n)) return '/img/dish-seafood.jpg';
  if (/dosa|idli|south indian/.test(n)) return '/img/dish-south-indian.jpg';
  if (/salad|healthy/.test(n)) return '/img/dish-healthy.jpg';
  return '/img/dish-north-indian.jpg';
};
const log = h('div');
async function recoBox() {
  const r = await api('/api/recommendations');
  return h('div', {}, h('h2', {}, 'Picked for you'), h('small', {}, `Suggestions for ${r.meal}. ${r.weather.used ? `Weather: ${Math.round(r.weather.temp_c)}°C.` : r.weather.note}`),
    h('div', { class: 'grid' }, r.items.length ? r.items.map(d => card(h('img', { src: foodPhoto(d), alt: d.name, class: 'dish-photo', loading: 'lazy' }), h('b', {}, d.name), h('small', {}, `${d.restaurant} · ₹${d.price}`), h('ul', {}, d.reasons.map(x => h('li', {}, x))),
      btn('Add', async () => { await tool('add_to_cart', { dish_id: d.dish_id }); await drawCart(); }, 'go'))) : [h('p', {}, 'Nothing fits your limits right now.')]));
}

async function dishFinder() {
  const out = h('div', { class: 'grid' }), q = h('input', { placeholder: 'Search dishes, e.g. biryani' }), price = h('input', { type: 'number', min: 1, placeholder: 'Max price ₹' });
  const run = async () => {
    const dishes = await api(`/api/dishes?q=${encodeURIComponent(q.value)}&max_price=${+price.value || ''}`);
    out.replaceChildren(...(dishes.length ? dishes.map(d => card(h('img', { src: foodPhoto(d), alt: d.name, class: 'dish-photo', loading: 'lazy' }), h('b', {}, d.name), h('small', {}, `${d.restaurant} · ₹${d.price} · spice ${d.spice_level}/5 · ${d.eta_minutes} min`),
      h('small', {}, d.allergens.length ? `Contains: ${d.allergens.join(', ')}` : 'No listed allergens'),
      btn('Add', async () => { await tool('add_to_cart', { dish_id: d.id }); await drawCart(); }, 'go'))) : [h('p', {}, 'No matching dishes.')]));
  };
  await run();
  return h('div', {}, h('form', { onsubmit: e => { e.preventDefault(); run().catch(x => alert(x.message)); } }, q, price, h('button', { class: 'go' }, 'Find dishes')), out);
}

async function prefsBox() {
  const list = h('div'), input = h('input', { placeholder: 'e.g. I like South Indian breakfast', maxlength: 100 });
  const draw = items => list.replaceChildren(...(items.length ? items.map(p => h('div', {}, p.text, ' ', btn('Remove', async () => draw(await api('/api/preferences', { remove: p.id }))))) : [h('small', {}, 'Nothing saved. Genie only uses what you add here.')]));
  draw(await api('/api/preferences'));
  return card(h('h3', {}, 'Saved food preferences'), h('small', {}, 'Used for suggestions only. Allergens and diet always win, and nothing is ordered without your confirmation.'), list,
    h('form', { onsubmit: async e => { e.preventDefault(); if (input.value.trim()) { draw(await api('/api/preferences', { add: input.value })); input.value = ''; } } }, input, h('button', {}, 'Save')));
}

let stopGenie = null, speakOn = false;
const hearing = window.SpeechRecognition || window.webkitSpeechRecognition;
const say = (text, lang) => { // spoken output is optional and never counts as confirmation
  if (!speakOn || !window.speechSynthesis || !text) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = lang; speechSynthesis.speak(u);
};
const spokenPreview = p => `Your order is ${p.items.map(i => `${i.quantity} ${i.name}`).join(', ')}, total ${p.total} rupees. To place it, press the Confirm button on the screen. Saying yes does not place an order.`;
const VOICE_ERRORS = { 'not-allowed': 'Microphone permission was denied. Allow it in the browser settings, or type instead.', 'service-not-allowed': 'Voice input is blocked in this browser. Type instead.',
  'no-speech': 'I did not hear anything. Try again.', 'audio-capture': 'No microphone was found.', network: 'Speech recognition needs an internet connection.', aborted: '' };

function genie() {
  const input = h('input', { placeholder: 'Something spicy under ₹300…', maxlength: 1000 }), send = h('button', { class: 'go' }, 'Ask Genie');
  const stop = h('button', { type: 'button', hidden: '' }, 'Stop');
  const note = h('small', { id: 'voice-note' }), lang = h('select', { 'aria-label': 'Voice language' }, h('option', { value: 'en-IN' }, 'English / Hinglish'), h('option', { value: 'hi-IN' }, 'हिन्दी'));
  const mic = h('button', { type: 'button', id: 'mic' }, '🎤 Speak'), aloud = h('input', { type: 'checkbox', id: 'aloud' });
  aloud.checked = speakOn;
  aloud.addEventListener('change', () => { speakOn = aloud.checked; if (!speakOn) window.speechSynthesis?.cancel(); });
  let rec = null;
  if (!hearing) { mic.disabled = true; note.textContent = 'Voice input is not supported in this browser (try Chrome or Edge). You can still type.'; }
  mic.addEventListener('click', () => {
    if (rec) return rec.stop();
    let failed = false;
    rec = new hearing(); rec.lang = lang.value; rec.interimResults = true; rec.continuous = false;
    rec.onresult = e => { input.value = [...e.results].map(r => r[0].transcript).join(' '); };
    rec.onerror = e => { failed = true; note.textContent = VOICE_ERRORS[e.error] ?? `Voice input failed (${e.error}). You can type instead.`; };
    rec.onend = () => { rec = null; mic.textContent = '🎤 Speak'; if (!failed) { note.textContent = input.value ? 'Check the text, fix it if needed, then press Ask Genie. Nothing is sent automatically.' : 'Nothing was recognised.'; input.focus(); } };
    try { rec.start(); mic.textContent = '■ Stop listening'; note.textContent = 'Listening…'; } catch { rec = null; note.textContent = 'Could not start the microphone. Type instead.'; }
  });
  stop.addEventListener('click', () => stopGenie?.abort());
  return [title('Genie', 'Genie fills your cart. Only you can place the order.'), btn('Clear limits set in chat', () => api('/api/constraints/clear', {})), h('div', {}, mic, ' ', lang, ' ', h('label', {}, aloud, ' Read replies aloud'), ' ', btn('Silence', () => window.speechSynthesis?.cancel()), note), log, h('form', { onsubmit: async e => {
    e.preventDefault();
    const message = input.value.trim();
    if (!message || send.disabled) return;
    window.speechSynthesis?.cancel(); input.value = ''; send.disabled = true; stop.hidden = false;
    log.append(h('div', { class: 'card msg me' }, message));
    let live = null; // the bubble currently filling with streamed text
    const show = ev => {
      if (ev.type === 'delta') { live ??= log.appendChild(h('div', { class: 'card msg' })); live.append(ev.text); }
      if (ev.type === 'text') { say(ev.text, lang.value); if (live) live.textContent = ev.text; else log.append(h('div', { class: 'card msg' }, ev.text)); live = null; }
      if (ev.type === 'error') log.append(card(ev.error));
      if (ev.type === 'tool') {
  const activity = h('details', { class: 'card tool-activity' },
    h('summary', {}, `${ev.ok ? '✓' : '✗'} ${ev.name.replaceAll('_', ' ')}`),
    h('b', {}, 'Input'),
    h('pre', {}, JSON.stringify(ev.input ?? {}, null, 2)),
    h('b', {}, 'Result'),
    h('pre', {}, JSON.stringify(ev.result ?? null, null, 2))
  );
  log.append(activity);
  if (ev.ok && ev.name === 'preview_order') {
    log.append(preview(ev.result));
    say(spokenPreview(ev.result), lang.value);
  }
  if (ev.ok && ev.name.endsWith('cart')) drawCart();
}
    };
    stopGenie = new AbortController();
    try {
      const r = await fetch('/api/genie', { method: 'POST', body: JSON.stringify({ message }), signal: stopGenie.signal, headers: { authorization: `Bearer ${token()}` } });
      if (!r.ok) throw new Error((await r.json()).error);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buf = '';;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parts = (buf + value).split('\n'); buf = parts.pop();
        parts.filter(Boolean).forEach(l => show(JSON.parse(l)));
      }
    } catch (x) { log.append(card(x.name === 'AbortError' ? 'Stopped.' : x.message)); }
    stopGenie = null; send.disabled = false; stop.hidden = true; drawCart();
  } }, input, send, stop)];
}

function profileForm(p, mode) {
  const field = (name, attrs) => h('input', { name, placeholder: name, value: p[name], ...attrs });
  const select = (name, options) => h('select', { name }, options.map(o => h('option', { selected: p[name] === o ? '' : false }, o)));
  return h('form', { onsubmit: async e => {
    e.preventDefault();
    const d = new FormData(e.target), v = Object.fromEntries(d);
    const body = { ...v, budget: +v.budget, allergens: d.getAll('allergens'), lat: v.lat ? +v.lat : null, lng: v.lng ? +v.lng : null };
    try {
      if (mode === 'signup') sessionStorage.setItem('t', (await api('/api/auth/signup', body)).token);
      else await raw('/api/profile', body, 'PUT');
      mode === 'signup' ? render() : alert('Saved');
    } catch (x) { alert(x.message); }
  } }, field('name', mode === 'signup' ? { required: '' } : {}), mode === 'signup' && [field('email', { type: 'email', required: '' }), field('password', { type: 'password', minlength: 8, required: '' })],
    select('city', ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']), select('diet', ['veg', 'jain', 'eggetarian', 'nonveg']),
    field('address', {}), field('lat', { type: 'number', step: 'any' }), field('lng', { type: 'number', step: 'any' }), field('budget', { type: 'number', min: 1, required: '', value: p.budget ?? 500 }),
    ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'].map(a => h('label', {}, h('input', { type: 'checkbox', name: 'allergens', value: a, checked: p.allergens?.includes(a) ? '' : false }), a)),
    h('button', { class: 'go' }, mode === 'signup' ? 'Create account' : 'Save'));
}

function groupPreview(gid, p) {
  const pass = p.requires_approval && h('input', { type: 'password', placeholder: 'Host password to approve' });
  const box = card(h('h3', {}, 'Review group order'), lines({ ...p, items: p.items.map(i => ({ ...i, name: `${i.name} (${i.ordered_by})` })) }), h('small', {}, `Deliver to: ${p.address} · about ${p.eta_minutes} min`), pass,
    btn('Confirm group order', async () => {
      if (pass) await api('/api/confirmations/approve', { confirmation_id: p.confirmation_id, password: pass.value });
      const o = await api(`/api/groups/${gid}/place`, { confirmation_id: p.confirmation_id });
      box.replaceChildren(h('b', {}, `Order placed: ${o.status}`), h('a', { href: `#order/${o.order_id}` }, ' Track it'));
    }, 'go'));
  return box;
}
const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const orderList = async bills => (await api('/api/orders')).map(o => card(h('b', {}, `${o.status} · ₹${o.total} `), h('a', { href: `#order/${o.order_id}` }, 'Details'), h('small', {}, `${new Date(o.created_at).toLocaleString()} · ${o.restaurant_id}`),
  o.items.map(i => h('div', {}, `${i.quantity} × ${i.name} ₹${i.quantity * i.unit_price}`)),
  !bills && h('small', {}, o.status === 'CANCELLED' ? '✕ CANCELLED' : STAGES.map(s => `${s === o.status ? '●' : '○'} ${s.replaceAll('_', ' ')}`).join('  ')),
  bills ? h('small', {}, `Delivery ₹${o.total - o.items.reduce((s, i) => s + i.quantity * i.unit_price, 0)} · No payment collected (demo)`)
    : ['PLACED', 'ACCEPTED'].includes(o.status) && btn('Cancel order', async () => { await tool('cancel_order', { order_id: o.order_id }); render(); })));

async function showCuisine(cuisine) {
  const { restaurants } = await tool('search_restaurants', { cuisine });
  const favs = await api('/api/favourites');
  $('#main').replaceChildren(...title(cuisine, 'Restaurants matching your food choice'), places(restaurants, favs));
}

async function homeDashboard() {
  let profile = {};
  try { profile = await api('/api/profile'); } catch {}
  const displayName = String(profile.name || profile.email?.split('@')[0] || 'there');
  const section = (label, ...children) => h('section', { class: 'home-section' },
    h('div', { class: 'section-heading' }, h('h2', {}, label)), ...children);

  const hero = h('section', { class: 'home-hero' },
    h('div', { class: 'hero-copy' },
      h('span', { class: 'eyebrow' }, 'YOUR FOOD, YOUR RULES'),
      h('h1', {}, `Welcome, ${displayName}!`),
      h('p', {}, 'Discover food you love, find nearby restaurants and let your personal Genie help you choose.'),
      h('div', { class: 'hero-actions' },
        btn('Ask Genie →', () => { location.hash = '#genie'; }, 'go'),
        btn('Explore food', () => { location.hash = '#explore'; }, 'secondary-btn')
      )
    ),
    h('div', { class: 'hero-art' },
      h('div', { class: 'food-orbit orbit-one' }, '🍜'),
      h('div', { class: 'food-orbit orbit-two' }, '🍕'),
      h('div', { class: 'food-orbit orbit-three' }, '🥗'),
      h('div', { class: 'food-center' }, '🍽️')
    )
  );

  const categories = [
    ['🥘', 'North Indian'],
    ['🍜', 'Chinese'],
    ['🍛', 'South Indian'],
    ['🍚', 'Biryani'],
    ['🍰', 'Desserts'],
    ['🥗', 'Healthy']
  ];

  const categoryCards = h('div', { class: 'category-grid' },
    categories.map(([emoji, cuisine]) => {
      const tile = btn(`${emoji}  ${cuisine}`, () => showCuisine(cuisine), 'category-tile');
      return tile;
    })
  );

  const picks = await recoBox();
  const nearby = await finder('Popular nearby');

  return [
    hero,
    section('Explore by category', categoryCards),
    section('Quick picks for you', picks),
    section('Popular nearby', ...nearby)
  ];
}

const pages = {
  dashboard: async () => await homeDashboard(),
  genie, explore: async () => [title('Explore food', 'Dishes that fit your diet and allergens'), await dishFinder(), await finder('Restaurants nearby')],
   categories: () => finder('Categories'),
  restaurants: () => finder('Restaurants'),
  favourites: async () => [title('Favourites'), places(await api('/api/favourites'), await api('/api/favourites'))],
  join: async token => [title('Join group order'), card(h('p', {}, 'Choose the name your friends will see.'), (() => {
    const name = h('input', { placeholder: 'Your name', maxlength: 40 });
    return h('form', { onsubmit: async e => { e.preventDefault(); try { const g = await api('/api/groups/join', { token, name: name.value }); location.hash = `#group/${g.id}`; } catch (x) { alert(x.message); } } }, name, h('button', { class: 'go' }, 'Join'));
  })())],
  group: async gid => {
    if (!gid) {
      const { restaurants } = await tool('search_restaurants'), pick = h('select', {}, restaurants.map(r => h('option', { value: r.id }, `${r.name} · ${r.cuisine}`))), name = h('input', { placeholder: 'Your name', maxlength: 40 });
      return [title('Group order', 'Start one order with friends. Everyone adds their own dishes.'), h('form', { onsubmit: async e => { e.preventDefault(); try { const g = await api('/api/groups', { restaurant_id: pick.value, name: name.value }); sessionStorage.setItem(`invite:${g.group_id}`, g.invite_token); location.hash = `#group/${g.group_id}`; } catch (x) { alert(x.message); } } }, pick, name, h('button', { class: 'go' }, 'Create group'))];
    }
    const g = await api(`/api/groups/${gid}`), menu = await tool('get_menu', { restaurant_id: g.restaurant_id }), invite = sessionStorage.getItem(`invite:${gid}`);
    const open = g.status === 'open', act = (path, body = {}) => async () => { await api(`/api/groups/${gid}/${path}`, body); render(); };
    return [title('Group order', open ? 'Updates every few seconds' : `Status: ${g.status}`),
      invite && open && card(h('b', {}, 'Invite link'), h('small', {}, `${location.origin}/#join/${invite}`)),
      g.members.map(m => card(h('b', {}, `${m.name}${m.is_you ? ' (you)' : ''}${m.is_host ? ' · host' : ''}`), m.items.map(i => h('div', {}, `${i.quantity} × ${i.name} — ₹${i.quantity * i.unit_price}`, open && m.is_you && [' ', btn('−', act('items', { dish_id: i.dish_id, quantity: -1 }))])), h('small', {}, `Items ₹${m.subtotal} · owes ₹${m.owes}`))),
      card(h('small', {}, `Items ₹${g.subtotal} · Delivery ₹${g.delivery_fee}`), h('b', {}, `Group total ₹${g.total}`)),
      open && [h('h3', {}, 'Add to your items (only dishes that suit you are shown)'), h('div', { class: 'grid' }, menu.dishes.map(d => card(h('img', { src: foodPhoto(d), alt: d.name, class: 'dish-photo', loading: 'lazy' }), h('b', {}, d.name), h('small', {}, `₹${d.price}`), btn('Add', act('items', { dish_id: d.id, quantity: 1 }), 'go'))))],
      open && (g.is_host ? [btn('Review and order', async () => { const p = await api(`/api/groups/${gid}/preview`, {}); $('#main').append(groupPreview(gid, p)); }, 'go'), ' ', btn('Close group', act('close'))] : btn('Leave group', async () => { await api(`/api/groups/${gid}/leave`, {}); location.hash = '#dashboard'; }))];
  },
  notifications: async () => { const n = await api('/api/notifications'); return [title('Notifications', 'Built from your real order status'), n.length ? n.map(x => card(h('b', {}, x.message), h('small', {}, new Date(x.created_at).toLocaleString()), h('a', { href: `#order/${x.order_id}` }, 'View order'))) : card('No notifications yet.')]; },
  order: async id => {
    const o = (await api('/api/orders')).find(x => x.order_id === id);
    if (!o) return [title('Order not found'), h('a', { href: '#history' }, 'Back to history')];
    const sub = o.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    return [title('Order details', o.order_id), card(h('b', {}, o.status), h('small', {}, `Placed ${new Date(o.created_at).toLocaleString()} · about ${o.eta_minutes} min · ${o.address}`), o.items.map(i => h('div', {}, `${i.quantity} × ${i.name} — ₹${i.quantity * i.unit_price}`)), h('small', {}, `Subtotal ₹${sub} · Delivery ₹${o.total - sub}`), h('b', {}, `Total ₹${o.total}`),
      o.status !== 'CANCELLED' && STAGES.map(s => h('div', {}, `${STAGES.indexOf(s) <= STAGES.indexOf(o.status) ? '●' : '○'} ${s.replaceAll('_', ' ')}`)),
      ['PLACED', 'ACCEPTED'].includes(o.status) && btn('Cancel order', async () => { await tool('cancel_order', { order_id: o.order_id }); render(); })), h('a', { href: '#history' }, '← All orders')];
  },
  recipes: () => [title('Recipes'), card('The official dataset has no recipes, so none are shown.')],
  history: async () => { const o = await orderList(); return [title('Order history'), o.length ? o : card('No orders yet.')]; },
  bills: async () => { const o = await orderList(true); return [title('Bills'), o.length ? o : card('No bills yet.')]; },
  support: () => [title('Support'), card(h('b', {}, 'Can I cancel?'), h('p', {}, 'Yes, while the order is PLACED or ACCEPTED.')), card(h('b', {}, 'Allergies'), h('p', {}, 'Dishes listing your allergens are blocked. Data comes from the menu, so confirm severe allergies with the restaurant.'))],
  settings: async () => [title('Profile and settings'), profileForm(await api('/api/profile'), 'save'), await prefsBox(), btn('Log out', () => { api('/api/auth/logout', {}).catch(() => {}); sessionStorage.clear(); log.replaceChildren(); $('#cart').hidden = true; render(); })],
};

let timer, renderRun = 0;
async function render() {
  const run = ++renderRun; // a slower, older render must never overwrite a newer page
  const [route, arg] = location.hash.slice(1).split('/'), name = route in pages ? route : 'dashboard', tab = name === 'order' ? 'history' : name;
  $('#top').classList.remove('hide');
  clearTimeout(timer);
  $('#nav').replaceChildren(...(token() ? [...Object.keys(pages).filter(p => !['order', 'join'].includes(p)).map(p => h('a', { href: `#${p}`, class: p === tab ? 'on' : '' }, p[0].toUpperCase() + p.slice(1))),
    h('button', { id: 'count', onclick: () => { $('#cart').hidden = !$('#cart').hidden; } }, 'Cart')] : []));
  if (!token()) {
    const email = h('input', { type: 'email', placeholder: 'email' }), pass = h('input', { type: 'password', placeholder: 'password' });
    return $('#main').replaceChildren(...title('Your cravings. Your rules.').filter(Boolean), h('form', {}, email, pass, btn('Log in', async () => { sessionStorage.setItem('t', (await api('/api/auth/login', { email: email.value, password: pass.value })).token); render(); }, 'go')),
      h('h2', {}, 'New here?'), profileForm({}, 'signup'));
  }
  try { const content = [await pages[name](arg)].flat(3).filter(Boolean); if (run !== renderRun) return; $('#main').replaceChildren(...content); await drawCart(); if (name === 'group' && arg) timer = setTimeout(render, 5000);
    if ((name === 'history' || name === 'order') && $('#main').textContent.match(/● (PLACED|ACCEPTED|PREPARING|OUT)/)) timer = setTimeout(render, 5000); } catch (x) { if (run === renderRun) $('#main').replaceChildren(card(x.message, btn('Retry', render))); }
}

let last = 0;
addEventListener('scroll', () => {
  const y = Math.max(0, scrollY), move = y - last;
  if (y < 80) $('#top').classList.remove('hide');
  else if (Math.abs(move) < 8) return;
  else $('#top').classList.toggle('hide', move < 0); // down shows, up hides
  last = y;
}, { passive: true });
addEventListener('hashchange', render);
render();
