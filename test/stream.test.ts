import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';
import { readStream, type Model } from '../src/agent.ts';

async function setup(model: Model) {
  const db = await openDb(), srv = createServer(db, 1000, model).listen(0);
  const base = `http://localhost:${(srv.address() as any).port}`;
  const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 }) })).json() as any;
  const ask = (message: string, signal?: AbortSignal) => fetch(`${base}/api/genie`, { method: 'POST', body: JSON.stringify({ message }), headers: { authorization: `Bearer ${token}` }, signal });
  return { ask, token, base, close: async () => { srv.close(); await db.close(); } };
}
const lines = async (r: Response) => (await r.text()).trim().split('\n').map(l => JSON.parse(l));

test('text reaches the client before the model finishes', async t => {
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  const s = await setup(async ({ onText }) => { onText!('Hel'); await gate; onText!('lo'); return { content: [{ type: 'text', text: 'Hello' }] }; });
  t.after(s.close);
  const reader = (await s.ask('hi')).body!.pipeThrough(new TextDecoderStream()).getReader();
  const first = await reader.read();
  assert.deepEqual(JSON.parse(first.value!.trim()), { type: 'delta', text: 'Hel' }, 'first delta arrived while the model was still running');
  release();
  let rest = ''; for (;;) { const { value, done } = await reader.read(); if (done) break; rest += value; }
  assert.match(rest, /"delta","text":"lo"[\s\S]*"type":"text","text":"Hello"/);
});

test('client disconnect cancels the model request', async t => {
  let aborted!: () => void;
  const seen = new Promise<void>(r => (aborted = r));
  const s = await setup(async ({ onText, signal }) => {
    onText!('start');
    await new Promise(r => signal!.addEventListener('abort', r));
    aborted();
    return { content: [] };
  });
  t.after(s.close);
  const stop = new AbortController(), r = await s.ask('hi', stop.signal);
  await r.body!.getReader().read();
  stop.abort();
  await Promise.race([seen, new Promise((_, no) => setTimeout(() => no(new Error('model was not cancelled')), 3000))]);
});

test('stream failures: fallback before text, error after text', async t => {
  let calls = 0;
  const a = await setup(async ({ onText }) => { calls++; if (onText) throw new Error('boom'); return { content: [{ type: 'text', text: 'ok' }] }; });
  t.after(a.close);
  const ev = await lines(await a.ask('hi'));
  assert.equal(calls, 2);
  assert.deepEqual(ev.map(e => e.type), ['text']);

  const b = await setup(async ({ onText }) => { onText!('par'); throw new Error('secret detail'); });
  t.after(b.close);
  const out = await lines(await b.ask('hi'));
  assert.deepEqual(out.map(e => e.type), ['delta', 'error']);
  assert.equal(out[1].error, 'internal error', 'no internal details leak');
  assert.equal((await fetch(`${b.base}/api/genie`, { method: 'POST', body: '{"message":"x"}' })).status, 401);
});

test('SSE parser: split chunks, tool calls and usage', async () => {
  const sse = ['data: {"choices":[{"delta":{"content":"Hi "}}]}\n\ndata: {"choices":[{"delta":{"con', 'tent":"there"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"view_cart","arguments":"{\\"a\\""}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":null}"}}]}}],"x_groq":{"usage":{"prompt_tokens":5,"completion_tokens":3}}}\n\ndata: [DONE]\n\n'];
  const body = new ReadableStream({ start(c) { for (const p of sse) c.enqueue(new TextEncoder().encode(p)); c.close(); } });
  const deltas: string[] = [];
  const out = await readStream(new Response(body), d => deltas.push(d));
  assert.deepEqual(deltas, ['Hi ', 'there']);
  assert.deepEqual(out.content, [{ type: 'text', text: 'Hi there' }, { type: 'tool_use', id: 'c1', name: 'view_cart', input: {} }]);
  assert.deepEqual(out.usage, { input_tokens: 5, output_tokens: 3 });
});
