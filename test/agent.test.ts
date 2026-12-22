import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEval } from '../eval/run.ts';
import type { Model } from '../src/agent.ts';

// Scripted model: checks the loop and harness only. Not an M6 result.
const model: Model = async ({ messages, tools }) => {
  assert.ok(!tools.some(t => t.name === 'place_order'));
  return messages.at(-1).role === 'user' && typeof messages.at(-1).content === 'string'
    ? { content: [{ type: 'tool_use', id: 't1', name: 'place_order', input: { confirmation_id: 'x' } }] }
    : { content: [{ type: 'text', text: messages.at(-1).content[0].is_error ? 'What would you like?' : 'done' }] };
};

test('agent cannot place orders; eval harness runs', { skip: !process.env.DATA_DIR }, async () => {
  const r = await runEval(process.env.DATA_DIR!, model, 3);
  assert.equal(r.intents, 3);
  assert.equal(r.avg_tool_calls, 1);
  assert.equal(r.constraint_violations, 0);
  assert.ok(r.results.every(x => !x.failures.includes('request error')));
});
