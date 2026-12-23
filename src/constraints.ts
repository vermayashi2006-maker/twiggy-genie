import type { Db } from './db.ts';
import { ONTOLOGY, expandAllergen, type Diet } from './safety.ts';

const WORDS = Object.values(ONTOLOGY).flat().concat('nut', 'sesame', 'til', 'tahini', 'mustard', 'fish').join('|');

// Hindi (Devanagari) words, because voice input in Hindi arrives in this script. JavaScript's \b cannot be used with it.
const DEV: Record<string, string> = { 'मूंगफली': 'peanut', 'काजू': 'tree_nut', 'बादाम': 'tree_nut', 'अखरोट': 'tree_nut', 'दूध': 'dairy', 'पनीर': 'dairy', 'अंडा': 'egg', 'अंडे': 'egg', 'झींगा': 'shellfish', 'गेहूं': 'gluten', 'सोया': 'soy', 'तिल': 'sesame' };

/** Deterministic reading of limits typed in chat. It errs towards blocking more. */
export function extract(message: string) {
  const text = message.toLowerCase(), found: string[] = [];
  for (const s of text.split(/[.!?;।\n]+/)) {
    if (/एलर्जी|एलर्जिक|बिना|नहीं चाहिए|नही चाहिए|मत |नहीं/.test(s)) for (const [w, a] of Object.entries(DEV)) if (s.includes(w)) found.push(a);
    if (/allerg|intoleran|can'?t eat|cannot eat/.test(s)) {
      found.push(...s.match(new RegExp(`\\b(${WORDS})s?\\b`, 'g')) ?? []);
      const other = /allergic to (?:the )?([a-z]+)/.exec(s);
      if (other) found.push(other[1]);
    }
    for (const m of s.matchAll(new RegExp(`\\b(?:no|without|avoid|bina) (${WORDS})s?(?: ke)?\\b|\\b(${WORDS})s?[- ](?:free|nahi|mat)\\b|\\b(${WORDS})s? (?:nahi chahiye|mat (?:daal|dal|dalna)\\w*|se allergy)`, 'g'))) found.push(m[1] ?? m[2] ?? m[3]);
  }
  const diet: Diet | null = /\bjain\b|जैन/.test(text) ? 'jain' : /\beggetarian\b/.test(text) ? 'eggetarian' :
    /(?<!non[- ]?)\b(vegetarian|veg|shakahari)\b|शाकाहारी/.test(text) ? 'veg' : null;
  const m = /(?:under|below|within|budget(?: of| is)?|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})(?!\s*(?:min|km))|(\d{2,6})\s*(?:rs|rupees|rupaye|rupay|रुपये|रुपए)?\s*(?:se kam|ke andar|tak|से कम|के अंदर|तक|se (?:upar|zyada|jyada) (?:nahi|mat))/.exec(text);
  return { allergens: [...new Set(found.map(w => w === 'til' || w === 'tahini' ? 'sesame' : w).flatMap(expandAllergen))], diet, budget: m ? Number(m[1] ?? m[2]) : null };
}

/** Chat limits only add restrictions; only the user can clear them, never the model. */
export async function remember(db: Db, uid: string, message: string) {
  const c = extract(message);
  if (!c.allergens.length && !c.diet && !c.budget) return;
  await db.query(`insert into constraints as k values($1,$2,$3,$4) on conflict (user_id) do update set
    allergens=array(select distinct unnest(k.allergens || excluded.allergens)),
    diet=case when k.diet='jain' then k.diet else coalesce(excluded.diet,k.diet) end, budget=coalesce(excluded.budget,k.budget)`,
    [uid, c.allergens, c.diet, c.budget]);
}
