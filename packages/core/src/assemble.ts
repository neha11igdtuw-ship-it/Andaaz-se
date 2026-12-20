import { calibrate } from './calibrate';
import { formatRange } from './format';
import type {
  Confirmation,
  Ingredient,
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
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
  return base || 'item';
}

function nameKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function namesMatch(a: string, b: string): boolean {
  const ka = nameKey(a);
  const kb = nameKey(b);
  return ka.length > 0 && kb.length > 0 && (ka.includes(kb) || kb.includes(ka));
}

function windowsAt(windows: Window[], atSec: number): Window[] {
  return windows.filter((w) => atSec >= w.startSec - WINDOW_SLACK_SEC && atSec <= w.endSec + WINDOW_SLACK_SEC);
}

function buildConfirmation(ing: Ingredient): Confirmation {
  const q = ing.quantity;
  const heard = ing.phrase ? ` You heard "${ing.phrase}".` : '';
  const options =
    q.low !== null && q.high !== null && q.unit !== null
      ? uniqueValues([q.low, (q.low + q.high) / 2, q.high]).map((v) => ({
          label: formatRange(v, v, q.unit as Unit),
          low: v,
          high: v,
          unit: q.unit as Unit,
        }))
      : [];
  return {
    ingredientId: ing.id,
    question: `How much ${ing.name}?${heard}`,
    options,
  };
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

  const ingredients: Ingredient[] = draft.ingredients.map((d, i) => {
    const candidates = windowsAt(windows, d.atSec)
      .map((w) => segmentById.get(w.id))
      .filter((s): s is SegmentAnalysis => Boolean(s))
      .flatMap((s) => s.observations);
    const observation = candidates.filter((o) => namesMatch(o.ingredient, d.name)).sort((a, b) => b.confidence - a.confidence)[0];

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
  const allCues = segments.flatMap((s) => s.cues).filter((c) => c.atSec !== undefined);
  const steps: Step[] = orderedSteps.map((s, i) => {
    const next = orderedSteps[i + 1];
    const end = s.endSec ?? next?.startSec ?? Infinity;
    const seen = allCues.find((c) => (c.atSec as number) >= s.startSec && (c.atSec as number) < end);
    const cue = seen ? (s.cue ? `${s.cue} (seen: ${seen.description})` : seen.description) : s.cue;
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
