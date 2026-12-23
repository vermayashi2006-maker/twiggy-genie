import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extract } from '../src/constraints.ts';
import { expandAllergen } from '../src/safety.ts';

const none = { allergens: [], diet: null, budget: null };
test('Hinglish allergens and negation', () => {
  const cases: [string, string[]][] = [
    ['Mujhe moongphali se allergy hai', ['peanut']], ['peanut allergy hai bhai', ['peanut']], ['doodh se allergy hai', ['dairy']],
    ['bina paneer ke batao', ['dairy']], ['kaju nahi chahiye', ['tree_nut']], ['paneer mat dalna', ['dairy']],
    ['jhinga se allergy hai aur anda bhi nahi', ['shellfish', 'egg']], ['sesame se allergy hai', ['sesame']], ['til nahi chahiye', ['sesame']],
  ];
  for (const [text, want] of cases) assert.deepEqual([...extract(text).allergens].sort(), [...want].sort(), text);
  for (const text of ['Do biryani chahiye', 'Bhai ek paneer pizza add kar do', 'Isko hata do', 'Order confirm karne se pehle dikhao']) assert.deepEqual(extract(text), none, text);
});
test('Hinglish diet and budget', () => {
  assert.equal(extract('Jain food chahiye').diet, 'jain');
  assert.equal(extract('shakahari khana batao').diet, 'veg');
  assert.equal(extract('non veg chahiye').diet, null);
  for (const [text, n] of [['500 rupaye se kam', 500], ['Budget 500 se upar nahi jaana chahiye', 500], ['400 ke andar kuch batao', 400], ['300 tak ka khana', 300], ['Thoda budget mein batao', null]] as const) assert.equal(extract(text).budget, n, text);
  assert.deepEqual(expandAllergen('doodh'), ['dairy']);
});

test('Hindi (Devanagari) voice input', () => {
  for (const [text, want] of [['मुझे मूंगफली से एलर्जी है', ['peanut']], ['पनीर नहीं चाहिए', ['dairy']], ['बिना काजू के', ['tree_nut']], ['मुझे दूध और अंडे से एलर्जी है।', ['dairy', 'egg']]] as const)
    assert.deepEqual([...extract(text).allergens].sort(), [...want].sort(), text);
  assert.deepEqual(extract('दो बिरयानी चाहिए'), none);
  assert.equal(extract('जैन खाना चाहिए').diet, 'jain');
  assert.equal(extract('शाकाहारी खाना').diet, 'veg');
  assert.equal(extract('500 रुपये से कम').budget, 500);
});
