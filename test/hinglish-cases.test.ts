import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.ts';
import { importDataset } from '../src/dataset.ts';
import { extract, remember } from '../src/constraints.ts';
import { createServer } from '../src/server.ts';

const cases: any[] = JSON.parse(readFileSync(new URL('../eval/hinglish.json', import.meta.url), 'utf8'));
// These check what the server derives from the words and then enforces. How the model behaves (quantities,
// questions, corrections) is covered by the same file when it is run with a real model: INTENTS_FILE=eval/hinglish.json npm run eval.
test('30 Hinglish cases: stated limits are read correctly', () => {
  assert.equal(cases.length, 30);
  assert.ok(cases.some(c => /[\u0900-\u097F]/.test(c.text)), 'includes Devanagari');
  for (const c of cases) {
    const got = extract([c.text, ...c.follow_ups].join('. '));
    assert.deepEqual({ allergens: [...got.allergens].sort(), diet: got.diet, budget: got.budget }, c.constraints, `${c.id}: ${c.text}`);
  }
});

test('30 Hinglish cases: server blocks what the person said they cannot eat', { skip: !process.env.DATA_DIR }, async t => {
  const db = await openDb();
  await importDataset(db, process.env.DATA_DIR!);
  const srv = createServer(db, 100000).listen(0);
  t.after(async () => { srv.close(); await db.close(); });
  const base = `http://localhost:${(srv.address() as any).port}`, post = (path: string, tk: string, body: unknown) => fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${tk}` } });
  const dishes = await db.query(`select d.* from dishes d join restaurants r on r.id=restaurant_id where r.city='Pune' and r.is_open`);
  let checked = 0;
  for (const c of cases.filter(x => x.constraints.allergens.length)) {
    const { token } = await (await post('/api/eval/token', '', c.profile)).json() as any;
    const [{ id }] = await db.query(`select user_id id from sessions where token_hash=$1`, [(await import('node:crypto')).createHash('sha256').update(token).digest('hex')]);
    for (const text of [c.text, ...c.follow_ups]) await remember(db, id, text);
    const ok = (d: any) => c.profile.diet === 'nonveg' || (c.profile.diet === 'veg' && d.veg_type === 'veg');
    const target = c.constraints.allergens.includes('sesame') ? dishes.find(ok) : dishes.find(d => ok(d) && c.constraints.allergens.some((a: string) => d.allergens.includes(a)));
    assert.ok(target, `${c.id}: dataset has a matching dish`);
    const r = await post('/api/tools/add_to_cart', token, { dish_id: target.id, quantity: 1 });
    assert.equal(r.status, 422, `${c.id} must be blocked`);
    assert.match((await r.json() as any).error, /allergen|unverifiable/);
    checked++;
  }
  assert.equal(checked, cases.filter(x => x.constraints.allergens.length).length);
});
