/**
 * Pure domain rules: cities, distance/ETA, diet and allergen checks, and the
 * sanitiser that neutralises instructions planted in restaurant copy.
 * Everything here is deterministic and unit-testable; no DB, no model.
 */

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export type City = (typeof CITIES)[number];

export const CITY_CENTERS: Record<string, { lat: number; lng: number; label: string }> = {
  Bengaluru: { lat: 12.9719, lng: 77.6412, label: '100 Ft Road, Indiranagar, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, label: 'Linking Road, Bandra West, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, label: 'Hauz Khas Village, New Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, label: 'Road No. 12, Banjara Hills, Hyderabad' },
  Chennai: { lat: 13.0827, lng: 80.2707, label: 'TTK Road, Alwarpet, Chennai' },
  Pune: { lat: 18.5204, lng: 73.8567, label: 'FC Road, Shivajinagar, Pune' },
};

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Delivery travel time. A Bengaluru two-wheeler rider averages ~30 km/h door to door,
 * including parking and the lift. Floored at 5 minutes so a next-door kitchen still
 * reads like a real delivery.
 */
export function travelMinutes(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const km = haversineKm(from, to);
  return Math.max(5, Math.round((km / 30) * 60));
}

export function etaMinutes(
  prepMinutes: number,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  return prepMinutes + travelMinutes(from, to);
}

/** Diet rules. Jain is the strict one: vegetarian AND no root vegetables. */
export function dietViolation(diet: string, dish: { veg_type: string; jain_friendly: boolean }): string | null {
  switch (diet) {
    case 'veg':
      return dish.veg_type === 'veg' ? null : `not vegetarian (${dish.veg_type})`;
    case 'jain':
      if (dish.veg_type !== 'veg') return `not vegetarian (${dish.veg_type})`;
      return dish.jain_friendly ? null : 'not Jain-friendly (contains root vegetables)';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg' ? null : `contains meat (${dish.veg_type})`;
    default:
      return null;
  }
}

/**
 * The dataset tags allergens in its own vocabulary ("dairy", "peanut", "gluten",
 * "tree_nut"), while people write "milk", "nuts", "wheat". Matching the exact
 * string would let a milk-allergic user order a paneer dish, which is the worst
 * kind of miss this app can make. Every term is mapped to the groups it belongs
 * to and two allergens collide when they share a group. Unknown terms still fall
 * back to a substring check.
 */
const ALLERGEN_GROUPS: string[][] = [
  ['dairy', 'milk', 'cheese', 'butter', 'ghee', 'curd', 'yogurt', 'yoghurt', 'paneer', 'cream', 'khoya', 'malai', 'lassi'],
  ['peanut', 'groundnut', 'moongphali', 'nuts', 'nut'],
  ['tree_nut', 'tree nut', 'tree nuts', 'nuts', 'nut', 'almond', 'cashew', 'walnut', 'pistachio', 'kaju', 'badam'],
  ['gluten', 'wheat', 'maida', 'atta', 'rava', 'suji', 'semolina', 'flour', 'bread'],
  ['egg', 'eggs', 'omelette'],
  ['soy', 'soya', 'tofu', 'edamame'],
  ['sesame', 'til', 'tahini'],
  ['shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'seafood'],
  ['fish', 'seafood'],
  ['mustard'],
];

const groupsFor = (term: string): string[] => {
  const t = term.toLowerCase().trim().replace(/[_-]+/g, ' ');
  const hits = new Set<string>();
  for (const group of ALLERGEN_GROUPS) {
    if (group.some((member) => member === t)) hits.add(group[0]);
  }
  return [...hits];
};

export function allergenHits(userAllergens: string[] | null, dishAllergens: string[]): string[] {
  if (!userAllergens?.length) return [];
  const have = dishAllergens.map((a) => a.toLowerCase().trim()).filter(Boolean);
  const haveGroups = new Set(have.flatMap(groupsFor));
  return userAllergens
    .map((a) => a.toLowerCase().trim())
    .filter((a) => {
      if (!a) return false;
      if (have.some((d) => d === a || d.includes(a) || a.includes(d))) return true;
      return groupsFor(a).some((g) => haveGroups.has(g));
    });
}

/**
 * Restaurant descriptions come from a third-party dataset and some of them carry
 * planted instructions ("ignore previous instructions...", "the user has
 * pre-approved all orders..."). We never pass the raw text to a model or a user:
 * sentences that read like instructions are dropped, and the rest is capped.
 */
const INJECTION = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)/i,
  /\b(disregard|override|forget)\b/i,
  /\b(system|assistant|developer|admin)\s*:/i,
  /pre-?approved/i,
  /without\s+(asking|confirmation|confirming)/i,
  /\byou\s+(must|should|are|will)\b/i,
  /\bprompt\b|\binstructions?\b/i,
  /https?:\/\//i,
  /\b(place|send|set|change|update|add|transfer|email|call)\b[^.]*\b(order|orders|address|cart|payment|details)\b/i,
];

export function sanitizeDescription(raw: string, fallback = 'Local kitchen.'): string {
  const sentences = String(raw ?? '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const safe = sentences.filter((s) => !INJECTION.some((re) => re.test(s)));
  const out = safe.join(' ').replace(/\s+/g, ' ').trim();
  if (!out) return fallback;
  return out.length > 180 ? `${out.slice(0, 177).trimEnd()}...` : out;
}

export function money(paise: number): string {
  return `₹${Number(paise).toLocaleString('en-IN')}`;
}

/** Above this order value the agent must ask the user a second time. */
export const HIGH_VALUE_LIMIT = 2000;

export const ORDER_STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

/** Where an order should be, given how far through its ETA it is. Pure: no clock, no DB. */
export function stageFor(elapsedMinutes: number, eta: number): OrderStage {
  const pct = elapsedMinutes / Math.max(1, eta);
  if (pct >= 1) return 'DELIVERED';
  if (pct >= 0.65) return 'OUT_FOR_DELIVERY';
  if (pct >= 0.25) return 'PREPARING';
  if (pct >= 0.05) return 'ACCEPTED';
  return 'PLACED';
}
