import { z } from 'zod';

/** Coarse ingredient category. Drives how vague phrases ("thoda sa") map to amounts. */
export const IngredientClass = z.enum([
  'spice',
  'salt',
  'oil',
  'liquid',
  'sweetener',
  'vegetable',
  'dairy',
  'grain',
  'other',
]);
export type IngredientClass = z.infer<typeof IngredientClass>;

export const Unit = z.enum(['tsp', 'tbsp', 'cup', 'katori', 'ml', 'g', 'pinch', 'handful', 'piece']);
export type Unit = z.infer<typeof Unit>;

export const StatedQuantity = z.object({
  value: z.number().positive(),
  unit: Unit,
});
export type StatedQuantity = z.infer<typeof StatedQuantity>;

/* ---------- Transcript ---------- */

export const Word = z.object({
  text: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
});
export type Word = z.infer<typeof Word>;

/** A time range around one or more vague phrases, worth looking at in the video. */
export const Window = z.object({
  id: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  phrases: z.array(z.string()),
});
export type Window = z.infer<typeof Window>;

/* ---------- LLM outputs (validated before use) ---------- */

export const DraftIngredient = z.object({
  name: z.string().min(1),
  ingredientClass: IngredientClass.catch('other'),
  /** Exact quantity phrase spoken, e.g. "thoda sa". Omit when a number was stated. */
  phrase: z.string().optional(),
  stated: StatedQuantity.optional(),
  /** When in the video the ingredient is added or mentioned. */
  atSec: z.number().min(0),
});
export type DraftIngredient = z.infer<typeof DraftIngredient>;

export const DraftStep = z.object({
  text: z.string().min(1),
  startSec: z.number().min(0),
  endSec: z.number().min(0).optional(),
  /** Doneness cue spoken, e.g. "until the carrots turn glassy". */
  cue: z.string().optional(),
});
export type DraftStep = z.infer<typeof DraftStep>;

export const RecipeDraft = z.object({
  title: z.string().min(1),
  language: z.string().default('hi'),
  ingredients: z.array(DraftIngredient),
  steps: z.array(DraftStep),
});
export type RecipeDraft = z.infer<typeof RecipeDraft>;

export const Observation = z.object({
  ingredient: z.string(),
  estimate: StatedQuantity,
  /** What the model used for scale, e.g. "steel katori", "tablespoon". */
  reference: z.string().optional(),
  confidence: z.number().min(0).max(1),
});
export type Observation = z.infer<typeof Observation>;

export const VisualCue = z.object({
  atSec: z.number().min(0).optional(),
  description: z.string(),
});
export type VisualCue = z.infer<typeof VisualCue>;

export const SegmentAnalysis = z.object({
  windowId: z.string(),
  observations: z.array(Observation).default([]),
  cues: z.array(VisualCue).default([]),
  framesUsed: z.number().int().min(0).default(0),
});
export type SegmentAnalysis = z.infer<typeof SegmentAnalysis>;

/* ---------- Final recipe ---------- */

export const QuantityBasis = z.enum(['stated', 'video', 'lexicon', 'user', 'unknown']);
export type QuantityBasis = z.infer<typeof QuantityBasis>;

export const Quantity = z.object({
  low: z.number().nullable(),
  high: z.number().nullable(),
  unit: Unit.nullable(),
  display: z.string(),
  basis: QuantityBasis,
  confidence: z.number().min(0).max(1),
  needsConfirmation: z.boolean(),
});
export type Quantity = z.infer<typeof Quantity>;

export const Ingredient = z.object({
  id: z.string(),
  name: z.string(),
  ingredientClass: IngredientClass,
  phrase: z.string().optional(),
  atSec: z.number().min(0),
  quantity: Quantity,
});
export type Ingredient = z.infer<typeof Ingredient>;

export const Step = z.object({
  index: z.number().int().min(1),
  text: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().min(0).optional(),
  cue: z.string().optional(),
});
export type Step = z.infer<typeof Step>;

export const ConfirmationOption = z.object({
  label: z.string(),
  low: z.number(),
  high: z.number(),
  unit: Unit,
});
export type ConfirmationOption = z.infer<typeof ConfirmationOption>;

export const Confirmation = z.object({
  ingredientId: z.string(),
  question: z.string(),
  options: z.array(ConfirmationOption),
});
export type Confirmation = z.infer<typeof Confirmation>;

export const Recipe = z.object({
  title: z.string(),
  language: z.string(),
  ingredients: z.array(Ingredient),
  steps: z.array(Step),
  confirmations: z.array(Confirmation),
});
export type Recipe = z.infer<typeof Recipe>;

/* ---------- Pipeline status (shared by API, state machine and UI) ---------- */

export const RECIPE_STATUSES = [
  'created',
  'uploaded',
  'transcribing',
  'planning',
  'drafting',
  'awaiting_frames',
  'analyzing',
  'assembling',
  'done',
  'failed',
] as const;
export const RecipeStatus = z.enum(RECIPE_STATUSES);
export type RecipeStatus = z.infer<typeof RecipeStatus>;

/** What the API returns to the browser for one recipe (never includes internals like task tokens). */
export interface PublicRecipe {
  id: string;
  status: RecipeStatus;
  filename: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  durationSec?: number;
  windows?: Window[];
  recipe?: Recipe;
  /** Short-lived link to the uploaded video, for playback. */
  videoUrl?: string;
}
