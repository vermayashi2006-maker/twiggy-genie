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
  const pass = p.requires_high_value_confirmation && h('input', { type: 'password', placeholder: 'Password (order above ₹2000)' });
  const box = card(h('h3', {}, 'Review your order'), lines(p), h('small', {}, `Deliver to: ${p.address} · about ${p.eta_minutes} min`),
    p.over_budget && h('b', {}, 'This is above your default budget. '), pass,
    btn('Confirm order', async () => {
      if (pass) await api('/api/confirmations/approve', { confirmation_id: p.confirmation_id, password: pass.value });
      const o = await tool('place_order', { confirmation_id: p.confirmation_id, confirm_over_budget: p.over_budget });
      box.replaceChildren(h('b', {}, `Order placed: ${o.status}`), h('a', { href: '#history' }, ' Track it'));
      drawCart();
    }, 'go'));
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
    h('div', { class: 'grid' }, m.dishes.map(d => card(h('b', {}, d.name), h('small', {}, `₹${d.price} · spice ${d.spice_level}/5 · ${d.eta_minutes} min · ${d.veg_type}${d.jain_friendly ? ' · Jain' : ''}`),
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

const log = h('div');
function genie() {
  const input = h('input', { placeholder: 'Something spicy under ₹300…', maxlength: 1000 }), send = h('button', { class: 'go' }, 'Ask Genie');
  return [title('Genie', 'Genie fills your cart. Only you can place the order.'), log, h('form', { onsubmit: async e => {
    e.preventDefault();
    const message = input.value.trim();
    if (!message || send.disabled) return;
    input.value = ''; send.disabled = true;
    log.append(h('div', { class: 'card msg me' }, message));
    const show = ev => {
      if (ev.type === 'text') log.append(h('div', { class: 'card msg' }, ev.text));
      if (ev.type === 'error') log.append(card(ev.error));
      if (ev.type === 'tool') { log.append(h('small', {}, `${ev.ok ? '✓' : '✗'} ${ev.name.replaceAll('_', ' ')}${ev.ok ? '' : `: ${ev.result}`}`)); if (ev.ok && ev.name === 'preview_order') log.append(preview(ev.result)); }
    };
    try {
      const reader = (await raw('/api/genie', { message })).body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buf = '';;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parts = (buf + value).split('\n'); buf = parts.pop();
        parts.forEach(l => show(JSON.parse(l)));
      }
    } catch (x) { log.append(card(x.message)); }
    send.disabled = false; drawCart();
  } }, input, send)];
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
  } }, mode === 'signup' && [field('email', { type: 'email', required: '' }), field('password', { type: 'password', minlength: 8, required: '' })],
    select('city', ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']), select('diet', ['veg', 'jain', 'eggetarian', 'nonveg']),
    field('address', {}), field('lat', { type: 'number', step: 'any' }), field('lng', { type: 'number', step: 'any' }), field('budget', { type: 'number', min: 1, required: '', value: p.budget ?? 500 }),
    ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'].map(a => h('label', {}, h('input', { type: 'checkbox', name: 'allergens', value: a, checked: p.allergens?.includes(a) ? '' : false }), a)),
    h('button', { class: 'go' }, mode === 'signup' ? 'Create account' : 'Save'));
}

const orderList = async bills => (await api('/api/orders')).map(o => card(h('b', {}, `${o.status} · ₹${o.total}`), h('small', {}, `${new Date(o.created_at).toLocaleString()} · ${o.restaurant_id}`),
  o.items.map(i => h('div', {}, `${i.quantity} × ${i.name} ₹${i.quantity * i.unit_price}`)),
  bills ? h('small', {}, `Delivery ₹${o.total - o.items.reduce((s, i) => s + i.quantity * i.unit_price, 0)} · No payment collected (demo)`)
    : ['PLACED', 'ACCEPTED'].includes(o.status) && btn('Cancel order', async () => { await tool('cancel_order', { order_id: o.order_id }); render(); })));

const pages = {
  dashboard: async () => [title('What are you craving today?'), h('p', {}, h('a', { href: '#genie' }, 'Tell Genie →')), await finder('Recommended for you')],
  genie, explore: () => finder('Explore food'), categories: () => finder('Categories'),
  restaurants: () => finder('Restaurants'),
  favourites: async () => [title('Favourites'), places(await api('/api/favourites'), await api('/api/favourites'))],
  recipes: () => [title('Recipes'), card('The official dataset has no recipes, so none are shown.')],
  history: async () => { const o = await orderList(); return [title('Order history'), o.length ? o : card('No orders yet.')]; },
  bills: async () => { const o = await orderList(true); return [title('Bills'), o.length ? o : card('No bills yet.')]; },
  support: () => [title('Support'), card(h('b', {}, 'Can I cancel?'), h('p', {}, 'Yes, while the order is PLACED or ACCEPTED.')), card(h('b', {}, 'Allergies'), h('p', {}, 'Dishes listing your allergens are blocked. Data comes from the menu, so confirm severe allergies with the restaurant.'))],
  settings: async () => [title('Profile and settings'), profileForm(await api('/api/profile'), 'save'), btn('Log out', () => { sessionStorage.clear(); log.replaceChildren(); $('#cart').hidden = true; render(); })],
};

async function render() {
  const name = location.hash.slice(1) in pages ? location.hash.slice(1) : 'dashboard';
  $('#top').classList.remove('hide');
  $('#nav').replaceChildren(...(token() ? [...Object.keys(pages).map(p => h('a', { href: `#${p}`, class: p === name ? 'on' : '' }, p[0].toUpperCase() + p.slice(1))),
    h('button', { id: 'count', onclick: () => { $('#cart').hidden = !$('#cart').hidden; } }, 'Cart')] : []));
  if (!token()) {
    const email = h('input', { type: 'email', placeholder: 'email' }), pass = h('input', { type: 'password', placeholder: 'password' });
    return $('#main').replaceChildren(...title('Your cravings. Your rules.').filter(Boolean), h('form', {}, email, pass, btn('Log in', async () => { sessionStorage.setItem('t', (await api('/api/auth/login', { email: email.value, password: pass.value })).token); render(); }, 'go')),
      h('h2', {}, 'New here?'), profileForm({}, 'signup'));
  }
  try { $('#main').replaceChildren(...[await pages[name]()].flat(3).filter(Boolean)); await drawCart(); } catch (x) { $('#main').replaceChildren(card(x.message, btn('Retry', render))); }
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
