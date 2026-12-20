import { calibrate } from './calibrate';
import { priorRange } from './lexicon';
import { formatRange } from './format';
import type {
  Confirmation,
  Ingredient,
  Observation,
  Quantity,
  Recipe,
  RecipeDraft,
  SegmentAnalysis,
  Step,
  Unit,
  Window,
} from './schemas';

/** An ingredient may be added a little outside the exact window we sampled. */
const WINDOW_SLACK_SEC = 2;

function slug(s: string): string {
  const base = s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
  return base || 'item';
}

/** Lower-cased word tokens, with a trailing plural "s" dropped ("carrots" == "carrot"). */
function nameTokens(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

/**
 * How well an observation's ingredient name fits a draft name.
 * 2 = same words, 1 = one name's words are all in the other ("carrots" in "carrots, grated"), 0 = no match.
 * Whole words only: "salt" must not match "unsalted butter".
 */
function matchScore(a: string, b: string): number {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  const aInB = [...ta].every((t) => tb.has(t));
  const bInA = [...tb].every((t) => ta.has(t));
  if (aInB && bInA) return 2;
  return aInB || bInA ? 1 : 0;
}

function windowsAt(windows: Window[], atSec: number): Window[] {
  return windows.filter((w) => atSec >= w.startSec - WINDOW_SLACK_SEC && atSec <= w.endSec + WINDOW_SLACK_SEC);
}

function buildConfirmation(ing: Ingredient): Confirmation {
  const q = ing.quantity;
  const heard = ing.phrase ? ` You heard "${ing.phrase}".` : '';
  // With no usable estimate, offer typical amounts for this kind of ingredient so the question can always be answered.
  const range = q.low !== null && q.high !== null && q.unit !== null ? { low: q.low, high: q.high, unit: q.unit } : priorRange('small', ing.ingredientClass);
  const options = range
    ? uniqueValues([range.low, (range.low + range.high) / 2, range.high]).map((v) => ({
        label: formatRange(v, v, range.unit),
        low: v,
        high: v,
        unit: range.unit,
      }))
    : [];
  return { ingredientId: ing.id, question: `How much ${ing.name}?${heard}`, options };
}

function uniqueValues(values: number[]): number[] {
  const rounded = values.map((v) => Math.round(v * 100) / 100);
  return [...new Set(rounded)];
}

/**
 * Combine the transcript-derived draft with per-window video analysis.
 * Pure and deterministic: all model calls happen before this.
 */
export function mergeRecipe(draft: RecipeDraft, segments: SegmentAnalysis[], windows: Window[]): Recipe {
  const segmentById = new Map(segments.map((s) => [s.windowId, s]));

  const consumed = new Set<Observation>();
  const ingredients: Ingredient[] = draft.ingredients.map((d, i) => {
    const candidates = windowsAt(windows, d.atSec)
      .map((w) => segmentById.get(w.id))
      .filter((s): s is SegmentAnalysis => Boolean(s))
      .flatMap((s) => s.observations)
      .filter((o) => !consumed.has(o))
      .map((o) => ({ o, score: matchScore(o.ingredient, d.name) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || b.o.confidence - a.o.confidence);
    const observation = candidates[0]?.o;
    if (observation) consumed.add(observation);

    const quantity: Quantity = calibrate({
      phrase: d.phrase,
      stated: d.stated,
      ingredientClass: d.ingredientClass,
      observation,
    });

    return {
      id: `${slug(d.name)}-${i + 1}`,
      name: d.name,
      ingredientClass: d.ingredientClass,
      phrase: d.phrase,
      atSec: d.atSec,
      quantity,
    };
  });

  const orderedSteps = [...draft.steps].sort((a, b) => a.startSec - b.startSec);
  const allCues = segments.flatMap((s) => s.cues).filter((c): c is typeof c & { atSec: number } => c.atSec !== undefined);
  const steps: Step[] = orderedSteps.map((s, i) => {
    const next = orderedSteps[i + 1];
    const from = i === 0 ? 0 : s.startSec; // a cue before the first step belongs to it
    const to = s.endSec ?? next?.startSec ?? Infinity;
    const seen = allCues.filter((c) => c.atSec >= from && c.atSec < to).map((c) => c.description);
    const seenText = seen.length ? seen.join('; ') : undefined;
    const cue = seenText ? (s.cue ? `${s.cue} (seen: ${seenText})` : seenText) : s.cue;
    return { index: i + 1, text: s.text, startSec: s.startSec, endSec: s.endSec, cue };
  });

  return {
    title: draft.title,
    language: draft.language,
    ingredients,
    steps,
    confirmations: ingredients.filter((i) => i.quantity.needsConfirmation).map(buildConfirmation),
  };
}

/** Record the user's answer to a confirmation question. Returns a new recipe. */
export function applyConfirmation(
  recipe: Recipe,
  ingredientId: string,
  choice: { low: number; high: number; unit: Unit },
): Recipe {
  if (!recipe.ingredients.some((i) => i.id === ingredientId)) {
    throw new Error(`Unknown ingredient: ${ingredientId}`);
  }
  const quantity: Quantity = {
    low: choice.low,
    high: choice.high,
    unit: choice.unit,
    display: formatRange(choice.low, choice.high, choice.unit),
    basis: 'user',
    confidence: 1,
    needsConfirmation: false,
  };
  return {
    ...recipe,
    ingredients: recipe.ingredients.map((i) => (i.id === ingredientId ? { ...i, quantity } : i)),
    confirmations: recipe.confirmations.filter((c) => c.ingredientId !== ingredientId),
  };
}
