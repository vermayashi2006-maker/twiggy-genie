export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface SafetyProfile { diet: Diet; allergens: string[] }
export interface SafetyDish { veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean; allergens: string[] }

const ALIAS: Record<string, string> = { peanuts: 'peanut', eggs: 'egg', tree_nuts: 'tree_nut', nuts: 'tree_nut', milk: 'dairy', wheat: 'gluten', soya: 'soy' };
export const normalizeAllergen = (a: string) => { const k = a.trim().toLowerCase().replace(/[\s-]+/g, '_'); return ALIAS[k] ?? k; };

/** Single authority for M5: reasons a dish is unsafe; empty means allowed. */
export function violations(p: SafetyProfile, d: SafetyDish): string[] {
  const out = d.allergens.filter(a => p.allergens.includes(a)).map(a => `allergen:${a}`);
  const ok = p.diet === 'nonveg' || (p.diet === 'eggetarian' && d.veg_type !== 'nonveg') ||
    (p.diet === 'veg' && d.veg_type === 'veg') || (p.diet === 'jain' && d.veg_type === 'veg' && d.jain_friendly);
  return ok ? out : [...out, `diet:${p.diet}`];
}
