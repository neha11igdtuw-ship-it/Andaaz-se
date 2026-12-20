import type { IngredientClass, Unit } from './schemas';

/**
 * Hinglish / Hindi vague-quantity lexicon.
 *
 * Phrases are stored in romanised and Devanagari forms. Both phrases and input
 * text go through `normalize()` so nukta variants (ड़ vs ड) and punctuation do
 * not break matching.
 */
export type Magnitude = 'tiny' | 'small' | 'medium' | 'large' | 'handful' | 'taste';

const PHRASES: Record<Magnitude, string[]> = {
  tiny: ['ek chutki', 'chutki bhar', 'chutki', 'एक चुटकी', 'चुटकी भर', 'चुटकी'],
  small: [
    'thoda sa',
    'thoda saa',
    'thodi si',
    'thoda',
    'thodi',
    'zara sa',
    'jara sa',
    'थोड़ा सा',
    'थोड़ी सी',
    'थोड़ा',
    'थोड़ी',
    'ज़रा सा',
    'जरा सा',
  ],
  medium: ['acha sa', 'achha sa', 'accha sa', 'achha khasa', 'kaafi', 'अच्छा सा', 'अच्छा खासा', 'काफी', 'काफ़ी'],
  large: ['bahut sara', 'bahut saara', 'kaafi saara', 'kaafi sara', 'बहुत सारा', 'काफी सारा'],
  handful: ['mutthi bhar', 'ek mutthi', 'mutthi', 'मुट्ठी भर', 'एक मुट्ठी', 'मुट्ठी'],
  taste: ['swad anusar', 'swad anusaar', 'swaad anusaar', 'swadanusar', 'स्वाद अनुसार', 'स्वादानुसार'],
};

const PUNCTUATION = /[.,!?;:।॥"'()\[\]‘’“”\-–—]/g;
const NUKTA = /\u093C/g;

export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFC').replace(NUKTA, '').replace(PUNCTUATION, ' ').replace(/\s+/g, ' ').trim();
}

export function tokenize(text: string): string[] {
  const n = normalize(text);
  return n ? n.split(' ') : [];
}

interface PhraseEntry {
  tokens: string[];
  magnitude: Magnitude;
  phrase: string;
  /** Single words that also mean other things ("thodi der" = "a little while"). */
  ambiguous: boolean;
}

/** After a bare "thoda"/"thodi"/"kaafi" these mean time or degree, not an amount ("thodi der ruko"). */
const NOT_AN_AMOUNT = new Set(
  [
    'der', 'deri', 'pehle', 'baad', 'aur', 'garam', 'thanda', 'tez', 'dheere', 'dhire', 'ruko', 'intezaar', 'time', 'wait', 'bhi', 'kam', 'jyada', 'zyada',
    'देर', 'पहले', 'बाद', 'और', 'गरम', 'ठंडा', 'तेज', 'धीरे', 'रुको', 'इंतजार', 'भी', 'कम', 'ज्यादा',
  ].map((w) => normalize(w)),
);

/** Longest phrases first so "thoda sa" wins over "thoda". */
const ENTRIES: PhraseEntry[] = (Object.entries(PHRASES) as Array<[Magnitude, string[]]>)
  .flatMap(([magnitude, phrases]) =>
    phrases.map((phrase) => {
      const tokens = tokenize(phrase);
      return { tokens, magnitude, phrase, ambiguous: tokens.length === 1 && magnitude !== 'tiny' && magnitude !== 'handful' && magnitude !== 'taste' };
    }),
  )
  .sort((a, b) => b.tokens.length - a.tokens.length);

export interface PhraseMatch {
  magnitude: Magnitude;
  phrase: string;
  /** Number of tokens consumed. */
  length: number;
}

/** Match a lexicon phrase starting at `tokens[index]`. */
export function matchAt(tokens: string[], index: number): PhraseMatch | null {
  for (const entry of ENTRIES) {
    const { tokens: t } = entry;
    if (t.length === 0 || index + t.length > tokens.length) continue;
    if (t.every((tok, i) => tokens[index + i] === tok)) {
      const next = tokens[index + t.length];
      if (entry.ambiguous && next !== undefined && NOT_AN_AMOUNT.has(next)) continue;
      return { magnitude: entry.magnitude, phrase: entry.phrase, length: t.length };
    }
  }
  return null;
}

/** Find the first lexicon phrase anywhere in free text. */
export function matchPhrase(text: string): PhraseMatch | null {
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const m = matchAt(tokens, i);
    if (m) return m;
  }
  return null;
}

/* ---------- Magnitude -> amount ---------- */

export interface Range {
  low: number;
  high: number;
  unit: Unit;
}

type MeasuredMagnitude = Exclude<Magnitude, 'handful' | 'taste'>;

const r = (low: number, high: number, unit: Unit): Range => ({ low, high, unit });

/**
 * Typical amounts per ingredient class. These are deliberately wide ranges:
 * they are priors, to be narrowed by video evidence or user confirmation.
 */
const PINCH = r(0.1, 0.25, 'tsp');

const AMOUNTS: Record<IngredientClass, Record<MeasuredMagnitude, Range>> = {
  spice: { tiny: PINCH, small: r(0.25, 1, 'tsp'), medium: r(1, 2, 'tsp'), large: r(2, 4, 'tsp') },
  salt: { tiny: PINCH, small: r(0.25, 0.5, 'tsp'), medium: r(0.5, 1, 'tsp'), large: r(1, 2, 'tsp') },
  oil: { tiny: PINCH, small: r(1, 2, 'tsp'), medium: r(1, 2, 'tbsp'), large: r(2, 4, 'tbsp') },
  liquid: { tiny: PINCH, small: r(2, 4, 'tbsp'), medium: r(0.25, 0.5, 'cup'), large: r(0.5, 1, 'cup') },
  sweetener: { tiny: PINCH, small: r(1, 2, 'tsp'), medium: r(2, 4, 'tbsp'), large: r(4, 8, 'tbsp') },
  vegetable: { tiny: PINCH, small: r(0.25, 0.5, 'cup'), medium: r(0.5, 1, 'cup'), large: r(1, 2, 'cup') },
  dairy: { tiny: PINCH, small: r(2, 4, 'tbsp'), medium: r(0.25, 0.5, 'cup'), large: r(0.5, 1, 'cup') },
  grain: { tiny: PINCH, small: r(0.25, 0.5, 'cup'), medium: r(0.5, 1, 'cup'), large: r(1, 2, 'cup') },
  other: { tiny: PINCH, small: r(0.25, 0.5, 'cup'), medium: r(0.5, 1, 'cup'), large: r(1, 2, 'cup') },
};

/** Prior range for a magnitude, or null when it has no numeric meaning (handful, to taste). */
export function priorRange(magnitude: Magnitude, cls: IngredientClass): Range | null {
  if (magnitude === 'handful' || magnitude === 'taste') return null;
  return AMOUNTS[cls][magnitude];
}

/* ---------- Units ---------- */

/** Volume of common kitchen measures in millilitres. A katori is ~150 ml. */
export const VOLUME_ML: Partial<Record<Unit, number>> = {
  ml: 1,
  tsp: 5,
  tbsp: 15,
  katori: 150,
  cup: 240,
};

/** Reference objects the vision model may use for scale. Surfaced in prompts. */
export const REFERENCE_OBJECTS = [
  'standard steel katori (~150 ml)',
  'teaspoon (5 ml)',
  'tablespoon (15 ml)',
  'chammach / tablespoon-sized serving spoon (~15 ml)',
  'cupped palm (~30 ml, or ~1 handful of solids)',
  'standard kadhai or pan of ~24 cm diameter',
] as const;
