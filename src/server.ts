import http from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db } from './db.ts';
import { normalizeAllergen } from './safety.ts';
import { HttpError } from './errors.ts';
import { handleMcp } from './mcp.ts';
import { tools } from './tools.ts';
import { groq, genie, type Model } from './agent.ts';
import { readFileSync } from 'node:fs';
import { favourites, orders, approve } from './commerce.ts';
import { z } from 'zod';

const kdf = promisify(scrypt) as (p: string, s: string, n: number) => Promise<Buffer>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const check: (ok: unknown, msg: string) => asserts ok = (ok, msg) => { if (!ok) throw new HttpError(400, msg); };
const text = (v: unknown, max = 200): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

function profile(b: any) {
  check(['veg', 'jain', 'eggetarian', 'nonveg'].includes(b.diet), 'invalid diet');
  check(Array.isArray(b.allergens) && b.allergens.length <= 20 && b.allergens.every((a: unknown) => text(a, 40)), 'invalid allergens');
  check(text(b.city, 60), 'invalid city');
  check(Number.isInteger(b.budget) && b.budget > 0 && b.budget <= 1_000_000, 'invalid budget');
  check(b.address === undefined || b.address === '' || text(b.address, 300), 'invalid address');
  const pin = b.lat != null || b.lng != null;
  check(!pin || (Number.isFinite(b.lat) && Math.abs(b.lat) <= 90 && Number.isFinite(b.lng) && Math.abs(b.lng) <= 180), 'invalid coordinates');
  return [b.city.trim(), b.address ?? '', b.diet, [...new Set(b.allergens.map(normalizeAllergen))], b.budget, pin ? b.lat : null, pin ? b.lng : null] as unknown[];
}

async function issueToken(db: Db, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await db.query(`insert into sessions values($1,$2,now()+interval '7 days')`, [sha(token), userId]);
  return token;
}

/** Shared Bearer check, also for /mcp. */
export async function authenticate(db: Db, header?: string): Promise<string> {
  const token = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
  const [s] = token ? await db.query('select user_id from sessions where token_hash=$1 and expires_at>now()', [sha(token)]) : [];
  if (!s) throw new HttpError(401, 'unauthorized');
  return s.user_id;
}

async function body(req: http.IncomingMessage): Promise<any> {
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 16_000) throw new HttpError(413, 'body too large'); }
  try { const v = JSON.parse(raw); check(v && typeof v === 'object', 'invalid JSON'); return v; }
  catch { throw new HttpError(400, 'invalid JSON'); }
}

export function createServer(db: Db, limit = Number(process.env.RATE_LIMIT ?? 300), model: Model = groq) {
  const hits = new Map<string, number>();
  setInterval(() => hits.clear(), 60_000).unref();

  function throttle(req: http.IncomingMessage) {
    const fwd = process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim() : '';
    const ip = fwd || (req.socket.remoteAddress ?? '');
    hits.set(ip, (hits.get(ip) ?? 0) + 1);
    if (hits.get(ip)! > limit) throw new HttpError(429, 'too many requests');
  }

  async function route(req: http.IncomingMessage) {
    const path = (req.url ?? '').split('?')[0];
    const key = `${req.method} ${path}`;
    if (req.method === 'POST') throttle(req);
    const tool = /^POST \/api\/tools\/([a-z_]+)$/.exec(key)?.[1];
    if (tool && Object.hasOwn(tools, tool)) {
      const id = await authenticate(db, req.headers.authorization);
      const args = z.object(tools[tool].input).safeParse(await body(req));
      check(args.success, 'invalid arguments');
      return tools[tool].run(db, id, args.data);
    }
    if (key === 'GET /api/orders') return orders(db, await authenticate(db, req.headers.authorization));
    if (path === '/api/favourites') {
      const id = await authenticate(db, req.headers.authorization);
      const b = req.method === 'POST' ? await body(req) : {};
      return favourites(db, id, text(b.restaurant_id) ? b.restaurant_id : undefined, b.on === true);
    }
    if (key === 'POST /api/confirmations/approve') {
      const id = await authenticate(db, req.headers.authorization);
      const b = await body(req);
      check(text(b.password) && text(b.confirmation_id), 'password and confirmation_id required');
      const [u] = await db.query('select password_hash from users where id=$1', [id]);
      const [salt, hash] = String(u?.password_hash ?? '').split(':');
      if (!hash || !timingSafeEqual(await kdf(b.password, salt, 64), Buffer.from(hash, 'hex'))) throw new HttpError(403, 'password check failed');
      return approve(db, id, b.confirmation_id);
    }
    if (key === 'POST /api/eval/token') {
      const id = randomUUID();
      await db.query('insert into users(id,city,address,diet,allergens,budget,lat,lng) values($1,$2,$3,$4,$5,$6,$7,$8)', [id, ...profile(await body(req))]);
      return { token: await issueToken(db, id) };
    }
    if (key === 'POST /api/auth/signup') {
      const b = await body(req);
      check(text(b.email) && /^\S+@\S+\.\S+$/.test(b.email), 'invalid email');
      check(text(b.password) && b.password.length >= 8, 'password needs 8+ characters');
      const id = randomUUID(), salt = randomBytes(16).toString('hex');
      const hash = `${salt}:${(await kdf(b.password, salt, 64)).toString('hex')}`;
      const made = await db.query(`insert into users(id,email,password_hash,city,address,diet,allergens,budget,lat,lng)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (email) do nothing returning id`, [id, b.email.toLowerCase(), hash, ...profile(b)]);
      if (!made.length) throw new HttpError(409, 'email already registered');
      return { token: await issueToken(db, id) };
    }
    if (key === 'POST /api/auth/login') {
      const b = await body(req);
      check(text(b.email) && text(b.password), 'email and password required');
      const [u] = await db.query('select id,password_hash from users where email=$1', [b.email.toLowerCase()]);
      const [salt, hash] = (u?.password_hash ?? `x:${'0'.repeat(128)}`).split(':');
      const match = timingSafeEqual(await kdf(b.password, salt, 64), Buffer.from(hash, 'hex'));
      if (!u || !match) throw new HttpError(401, 'wrong email or password');
      return { token: await issueToken(db, u.id) };
    }
    if (path === '/api/profile' && (req.method === 'GET' || req.method === 'PUT')) {
      const id = await authenticate(db, req.headers.authorization);
      if (req.method === 'PUT') await db.query('update users set city=$2,address=$3,diet=$4,allergens=$5,budget=$6,lat=$7,lng=$8 where id=$1', [id, ...profile(await body(req))]);
      return (await db.query('select email,city,address,lat,lng,diet,allergens,budget from users where id=$1', [id]))[0];
    }
    throw new HttpError(404, 'not found');
  }

  return http.createServer(async (req, res) => {
    let status = 200, out: unknown;
    try {
      const asset = req.method === 'GET' && ({ '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] } as Record<string, string[]>)[req.url!.split('?')[0]];
      if (asset) return res.writeHead(200, { 'content-type': `${asset[1]}; charset=utf-8`, 'content-security-policy': "default-src 'self'" })
        .end(readFileSync(new URL(`../web/${asset[0]}`, import.meta.url)));
      if (req.url?.split('?')[0] === '/mcp') {
        const uid = await authenticate(db, req.headers.authorization);
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        return await handleMcp(db, uid, req, res, await body(req));
      }
      if (req.method === 'POST' && req.url?.split('?')[0] === '/api/genie') {
        const uid = await authenticate(db, req.headers.authorization);
        throttle(req);
        const { message } = await body(req);
        check(text(message, 1000), 'message required');
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        const send = (e: unknown) => res.write(JSON.stringify(e) + '\n');
        try { await genie(db, uid, message, model, send); }
        catch (e) {
          if (!(e instanceof HttpError)) console.error(e);
          send({ type: 'error', error: e instanceof HttpError ? e.message : 'internal error' });
        }
        return res.end();
      }
      out = await route(req);
    }
    catch (e) {
      status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      out = { error: e instanceof HttpError ? e.message : 'internal error' };
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  });
}
