import { formatRange } from './format';
import { matchPhrase, priorRange, VOLUME_ML, type Range } from './lexicon';
import type { IngredientClass, Observation, Quantity, StatedQuantity, Unit } from './schemas';

export interface CalibrateInput {
  /** Spoken quantity phrase such as "thoda sa". */
  phrase?: string;
  /** Exact quantity the cook stated, e.g. "2 tbsp". */
  stated?: StatedQuantity;
  ingredientClass: IngredientClass;
  /** Quantity estimated from video frames, if any. */
  observation?: Pick<Observation, 'estimate' | 'confidence' | 'reference'>;
}

/** Below this a video estimate is noise and is ignored entirely. */
export const MIN_USABLE_CONFIDENCE = 0.4;
/** At or above this a video estimate may narrow the linguistic prior. */
export const MIN_VIDEO_CONFIDENCE = 0.6;
/** Below this confidence the user is asked rather than guessed at. `needsConfirmation` is derived from it. */
export const CONFIRM_BELOW = 0.55;
/** Prior ranges wider than this (high/low) are too loose to accept without asking. */
const WIDE_PRIOR_RATIO = 2.5;
/** How far outside the prior range a video estimate may sit before it counts as a contradiction. */
const PRIOR_SLACK = 1.5;
/** Half-width of the range built around a video estimate. */
const VIDEO_SPREAD = 0.25;

function toMl(value: number, unit: Unit): number | null {
  const f = VOLUME_ML[unit];
  return f === undefined ? null : value * f;
}

function fromMl(ml: number, unit: Unit): number {
  return ml / (VOLUME_ML[unit] as number);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Build a Quantity; `needsConfirmation` always follows from `confidence` so the two cannot disagree. */
function quantity(q: Omit<Quantity, 'display' | 'needsConfirmation'> & { display?: string; needsConfirmation?: boolean }): Quantity {
  const display =
    q.display ?? (q.low !== null && q.high !== null && q.unit ? formatRange(q.low, q.high, q.unit) : 'Not specified');
  return { ...q, display, needsConfirmation: q.needsConfirmation ?? q.confidence < CONFIRM_BELOW };
}

/**
 * Turn what was said and what was seen into a quantity with an honest confidence.
 *
 * Order of trust: exact stated number > video estimate that agrees with the
 * linguistic prior > the prior alone > unknown. A video estimate that contradicts
 * the prior is never silently trusted; it lowers confidence and asks the user.
 */
export function calibrate(input: CalibrateInput): Quantity {
  const { phrase, stated, ingredientClass, observation } = input;

  if (stated) {
    return quantity({ low: stated.value, high: stated.value, unit: stated.unit, basis: 'stated', confidence: 0.95 });
  }

  const match = phrase ? matchPhrase(phrase) : null;

  if (match?.magnitude === 'taste') {
    return quantity({ low: null, high: null, unit: null, display: 'To taste', basis: 'lexicon', confidence: 0.9 });
  }
  if (match?.magnitude === 'handful') {
    return quantity({ low: 1, high: 1, unit: 'handful', display: 'A handful', basis: 'lexicon', confidence: 0.8 });
  }

  const prior: Range | null = match ? priorRange(match.magnitude, ingredientClass) : null;
  const usable = observation && observation.confidence >= MIN_USABLE_CONFIDENCE ? observation : undefined;
  const strong = usable && usable.confidence >= MIN_VIDEO_CONFIDENCE ? usable : undefined;

  // No linguistic prior: video is all we have. A weak estimate is still offered, but flagged.
  if (!prior) {
    if (usable) {
      const { value, unit } = usable.estimate;
      return quantity({
        low: round(value * (1 - VIDEO_SPREAD)),
        high: round(value * (1 + VIDEO_SPREAD)),
        unit,
        basis: 'video',
        confidence: Math.min(0.75, usable.confidence),
      });
    }
    return quantity({ low: null, high: null, unit: null, basis: 'unknown', confidence: 0, needsConfirmation: true });
  }

  const wide = prior.high / prior.low > WIDE_PRIOR_RATIO;
  // A wide prior with no evidence is worth one question; a narrow one is not.
  const priorOnly = quantity({
    low: prior.low,
    high: prior.high,
    unit: prior.unit,
    basis: 'lexicon',
    confidence: wide ? 0.5 : 0.65,
  });

  if (!strong) return priorOnly;

  // Both: compare in millilitres when the units allow it.
  const obsMl = toMl(strong.estimate.value, strong.estimate.unit);
  const lowMl = toMl(prior.low, prior.unit);
  const highMl = toMl(prior.high, prior.unit);
  if (obsMl === null || lowMl === null || highMl === null) {
    // Not comparable (e.g. grams vs a volume prior): keep the prior and ask.
    return { ...priorOnly, confidence: 0.45, needsConfirmation: true };
  }

  const inside = obsMl >= lowMl && obsMl <= highMl;
  const nearby = obsMl >= lowMl / PRIOR_SLACK && obsMl <= highMl * PRIOR_SLACK;
  if (!inside && !nearby) {
    return { ...priorOnly, confidence: 0.35, needsConfirmation: true };
  }

  const lo = Math.max(obsMl * (1 - VIDEO_SPREAD), lowMl / PRIOR_SLACK);
  const hi = Math.min(obsMl * (1 + VIDEO_SPREAD), highMl * PRIOR_SLACK);
  return quantity({
    low: round(fromMl(lo, prior.unit)),
    high: round(fromMl(hi, prior.unit)),
    unit: prior.unit,
    basis: 'video',
    // Agreeing squarely with the prior earns more trust than merely landing near it.
    confidence: inside ? Math.min(0.9, strong.confidence) : Math.min(0.65, strong.confidence),
  });
}
