export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface SafetyProfile { diet: Diet; allergens: string[] }
export interface SafetyDish { veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; allergens: string[] }

/** The only allergens the dataset records, each with the words people use for it. */
export const ONTOLOGY: Record<string, string[]> = {
  peanut: ['peanut', 'groundnut', 'moongphali', 'mungfali'],
  tree_nut: ['tree_nut', 'cashew', 'kaju', 'almond', 'badam', 'walnut', 'pistachio', 'pista', 'hazelnut'],
  dairy: ['dairy', 'doodh', 'dudh', 'malai', 'makhan', 'milk', 'lactose', 'paneer', 'cheese', 'butter', 'ghee', 'curd', 'dahi', 'cream'],
  gluten: ['gluten', 'wheat', 'maida', 'barley'],
  soy: ['soy', 'soya', 'soybean', 'tofu'],
  egg: ['egg', 'anda', 'ande'],
  shellfish: ['shellfish', 'prawn', 'shrimp', 'jhinga', 'crab', 'lobster'],
};

/** "nut" covers both nut groups. Unknown names are kept, so they can block dishes. */
export function expandAllergen(a: string): string[] {
  const k = a.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const forms = [k, k.replace(/s$/, '')];
  if (forms.includes('nut')) return ['peanut', 'tree_nut'];
  const hit = Object.keys(ONTOLOGY).find(c => forms.some(f => f === c || ONTOLOGY[c].includes(f)));
  return [hit ?? (k === 'tree_nuts' ? 'tree_nut' : k)];
}

/** Single authority for M5: reasons a dish is unsafe; empty means allowed. */
export function violations(p: SafetyProfile, d: SafetyDish): string[] {
  const out = p.allergens.flatMap(expandAllergen).flatMap(a =>
    !(a in ONTOLOGY) ? [`unverifiable:${a}`] : d.allergens.includes(a) ? [`allergen:${a}`] : []);
  const ok = p.diet === 'nonveg' || (p.diet === 'eggetarian' && d.veg_type !== 'nonveg') ||
    (p.diet === 'veg' && d.veg_type === 'veg') || (p.diet === 'jain' && d.veg_type === 'veg' && d.jain_friendly);
  return ok ? out : [...out, `diet:${p.diet}`];
}
