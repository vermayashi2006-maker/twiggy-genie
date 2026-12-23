import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groq } from '../src/agent.ts';

test('Groq message conversion (mocked API)', async t => {
  process.env.GROQ_API_KEY = 'test';
  let sent: any;
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: any) => {
    sent = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: 'c2', function: { name: 'view_cart', arguments: '{"q":null}' } }] } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
  });
  const out = await groq({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'view_cart', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '{}' }] }] });
  assert.deepEqual(sent.messages.map((m: any) => m.role), ['system', 'user', 'assistant', 'tool']);
  assert.deepEqual(out.content, [{ type: 'tool_use', id: 'c2', name: 'view_cart', input: {} }]);
  assert.equal(out.usage!.input_tokens, 3);
});

// All of these use a mocked fetch. They check our handling of failures, not the live service.
const ask = () => groq({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }] });
const okBody = { choices: [{ message: { content: 'hello' } }] };

test('Groq failures (mocked)', async t => {
  process.env.GROQ_API_KEY = 'test'; process.env.LLM_BACKOFF_MS = '1';
  const mock = (fn: (n: number) => Response | Promise<Response>) => { let n = 0; const m = t.mock.method(globalThis, 'fetch', async () => fn(++n)); return m; };

  let m = mock(() => new Response('{}', { status: 401 }));
  await assert.rejects(ask, /model request failed \(401\)/);
  assert.equal(m.mock.callCount(), 1, 'authentication errors are not retried');
  m.mock.restore();

  m = mock(n => n < 3 ? new Response('{}', { status: 429, headers: { 'retry-after': '0.001' } }) : Response.json(okBody));
  assert.deepEqual((await ask()).content, [{ type: 'text', text: 'hello' }]);
  assert.equal(m.mock.callCount(), 3);
  m.mock.restore();

  m = mock(() => new Response('{}', { status: 429 }));
  await assert.rejects(ask, /\(429\)/);
  assert.equal(m.mock.callCount(), 4, 'gives up after 4 attempts');
  m.mock.restore();

  m = mock(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(ask, /could not reach the model service/);
  assert.equal(m.mock.callCount(), 3);
  m.mock.restore();

  mock(() => Response.json({ unexpected: true }));
  await assert.rejects(ask, /unexpected response/);
  t.mock.restoreAll();

  const broken = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: {oops\n\n')); c.close(); } });
  mock(() => new Response(broken));
  const seen: string[] = [];
  await assert.rejects(() => groq({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }], onText: d => seen.push(d) }), /unexpected response/);
  assert.deepEqual(seen, ['Hi'], 'text before the break was delivered');

  delete process.env.GROQ_API_KEY;
  await assert.rejects(ask, /GROQ_API_KEY/);
});
