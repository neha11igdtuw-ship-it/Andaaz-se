import { formatRange } from './format';
import { matchPhrase, priorRange, VOLUME_ML, type Range } from './lexicon';
import type { IngredientClass, Observation, Quantity, StatedQuantity, Unit } from './schemas';

export interface CalibrateInput {
  /** Spoken quantity phrase such as "thoda sa". */
  phrase?: string;
  /** Exact quantity the cook stated, e.g. "2 chammach". */
  stated?: StatedQuantity;
  ingredientClass: IngredientClass;
  /** Quantity estimated from video frames, if any. */
  observation?: Pick<Observation, 'estimate' | 'confidence' | 'reference'>;
}

/** Below this, a video estimate is too shaky to narrow the prior range. */
export const MIN_VIDEO_CONFIDENCE = 0.6;
/** Below this, we ask the user rather than guess. */
export const CONFIRM_BELOW = 0.55;
/** Prior ranges wider than this (high/low) are too loose to accept without asking. */
const WIDE_PRIOR_RATIO = 2.5;
/** A video estimate may sit this far outside the prior range before we call it a conflict. */
const PRIOR_SLACK = 2;
/** Half-width of the range built around a video estimate. */
const VIDEO_SPREAD = 0.25;

function toMl(value: number, unit: Unit): number | null {
  const f = VOLUME_ML[unit];
  return f === undefined ? null : value * f;
}

function fromMl(ml: number, unit: Unit): number {
  return ml / (VOLUME_ML[unit] as number);
}

function quantity(partial: Omit<Quantity, 'display'> & { display?: string }): Quantity {
  const display =
    partial.display ??
    (partial.low !== null && partial.high !== null && partial.unit ? formatRange(partial.low, partial.high, partial.unit) : 'Not specified');
  return { ...partial, display };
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
    return quantity({
      low: stated.value,
      high: stated.value,
      unit: stated.unit,
      basis: 'stated',
      confidence: 0.95,
      needsConfirmation: false,
    });
  }

  const match = phrase ? matchPhrase(phrase) : null;

  if (match?.magnitude === 'taste') {
    return quantity({
      low: null,
      high: null,
      unit: null,
      display: 'To taste',
      basis: 'lexicon',
      confidence: 0.9,
      needsConfirmation: false,
    });
  }

  if (match?.magnitude === 'handful') {
    return quantity({
      low: 1,
      high: 1,
      unit: 'handful',
      display: 'A handful',
      basis: 'lexicon',
      confidence: 0.8,
      needsConfirmation: false,
    });
  }

  const prior: Range | null = match ? priorRange(match.magnitude, ingredientClass) : null;
  const obs = observation && observation.confidence >= MIN_VIDEO_CONFIDENCE ? observation : undefined;

  // Video only: no linguistic prior to compare against.
  if (!prior) {
    if (obs) {
      const { value, unit } = obs.estimate;
      return quantity({
        low: round(value * (1 - VIDEO_SPREAD)),
        high: round(value * (1 + VIDEO_SPREAD)),
        unit,
        basis: 'video',
        confidence: Math.min(0.75, obs.confidence),
        needsConfirmation: obs.confidence < CONFIRM_BELOW,
      });
    }
    return quantity({ low: null, high: null, unit: null, basis: 'unknown', confidence: 0, needsConfirmation: true });
  }

  // Prior only.
  if (!obs) {
    return quantity({
      low: prior.low,
      high: prior.high,
      unit: prior.unit,
      basis: 'lexicon',
      confidence: 0.5,
      // A wide prior with no video evidence is worth one question; a narrow one is not.
      needsConfirmation: prior.high / prior.low > WIDE_PRIOR_RATIO,
    });
  }

  // Both: compare in millilitres when the units allow it.
  const obsMl = toMl(obs.estimate.value, obs.estimate.unit);
  const lowMl = toMl(prior.low, prior.unit);
  const highMl = toMl(prior.high, prior.unit);
  if (obsMl === null || lowMl === null || highMl === null) {
    // Not comparable (e.g. grams vs a volume prior): keep the prior, note low confidence.
    return quantity({
      low: prior.low,
      high: prior.high,
      unit: prior.unit,
      basis: 'lexicon',
      confidence: 0.45,
      needsConfirmation: true,
    });
  }

  const agrees = obsMl >= lowMl / PRIOR_SLACK && obsMl <= highMl * PRIOR_SLACK;
  if (!agrees) {
    return quantity({
      low: prior.low,
      high: prior.high,
      unit: prior.unit,
      basis: 'lexicon',
      confidence: 0.35,
      needsConfirmation: true,
    });
  }

  const lo = Math.max(obsMl * (1 - VIDEO_SPREAD), lowMl / PRIOR_SLACK);
  const hi = Math.min(obsMl * (1 + VIDEO_SPREAD), highMl * PRIOR_SLACK);
  return quantity({
    low: round(fromMl(lo, prior.unit)),
    high: round(fromMl(hi, prior.unit)),
    unit: prior.unit,
    basis: 'video',
    confidence: Math.min(0.9, obs.confidence),
    needsConfirmation: false,
  });
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
