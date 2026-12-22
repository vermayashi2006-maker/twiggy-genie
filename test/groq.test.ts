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
