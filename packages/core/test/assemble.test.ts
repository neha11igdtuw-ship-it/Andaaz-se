import { describe, expect, it } from 'vitest';
import { applyConfirmation, mergeRecipe } from '../src/assemble';
import { RecipeDraft, SegmentAnalysis, type Window } from '../src/schemas';
import { SAMPLE_RECIPE } from '../src/sample';
import { Recipe } from '../src/schemas';

const draft = RecipeDraft.parse({
  title: 'Gajar Halwa',
  ingredients: [
    { name: 'Carrots', ingredientClass: 'vegetable', stated: { value: 4, unit: 'cup' }, atSec: 5 },
    { name: 'Ghee', ingredientClass: 'oil', phrase: 'acha sa', atSec: 22 },
    { name: 'Cardamom powder', ingredientClass: 'spice', phrase: 'thoda sa', atSec: 70 },
  ],
  steps: [
    { text: 'Add carrots and stir.', startSec: 30, cue: 'until glassy' },
    { text: 'Grate carrots.', startSec: 3 },
  ],
});

const windows: Window[] = [
  { id: 'w1', startSec: 18, endSec: 27, phrases: ['acha sa'] },
  { id: 'w2', startSec: 66, endSec: 75, phrases: ['thoda sa'] },
];

const segments = [
  SegmentAnalysis.parse({
    windowId: 'w1',
    observations: [{ ingredient: 'ghee', estimate: { value: 1.5, unit: 'tbsp' }, confidence: 0.8 }],
    cues: [{ atSec: 35, description: 'carrots shrunk and glossy' }],
  }),
];

describe('mergeRecipe', () => {
  const recipe = mergeRecipe(draft, segments, windows);

  it('uses video evidence for the ingredient inside its window', () => {
    const ghee = recipe.ingredients.find((i) => i.name === 'Ghee');
    expect(ghee?.quantity.basis).toBe('video');
  });

  it('falls back to the prior where no video analysis exists, and asks the user', () => {
    const cardamom = recipe.ingredients.find((i) => i.name === 'Cardamom powder');
    expect(cardamom?.quantity.basis).toBe('lexicon');
    expect(recipe.confirmations.map((c) => c.ingredientId)).toEqual([cardamom?.id]);
    expect(recipe.confirmations[0]?.options.length).toBeGreaterThan(1);
  });

  it('orders and numbers steps, merging seen cues with spoken ones', () => {
    expect(recipe.steps.map((s) => s.index)).toEqual([1, 2]);
    expect(recipe.steps[0]?.text).toBe('Grate carrots.');
    expect(recipe.steps[1]?.cue).toBe('until glassy (seen: carrots shrunk and glossy)');
  });

  it('produces output that satisfies the schema', () => {
    expect(() => Recipe.parse(recipe)).not.toThrow();
    expect(() => Recipe.parse(SAMPLE_RECIPE)).not.toThrow();
  });

  it('works with no video at all', () => {
    const r = mergeRecipe(draft, [], []);
    expect(r.ingredients.every((i) => i.quantity.basis !== 'video')).toBe(true);
  });
});

describe('applyConfirmation', () => {
  it('records the answer and clears the question', () => {
    const recipe = mergeRecipe(draft, segments, windows);
    const id = recipe.confirmations[0]?.ingredientId as string;
    const next = applyConfirmation(recipe, id, { low: 0.5, high: 0.5, unit: 'tsp' });
    const item = next.ingredients.find((i) => i.id === id);
    expect(item?.quantity).toMatchObject({ basis: 'user', confidence: 1, display: '½ tsp', needsConfirmation: false });
    expect(next.confirmations).toHaveLength(0);
    // original untouched
    expect(recipe.confirmations).toHaveLength(1);
  });

  it('rejects unknown ingredients', () => {
    expect(() => applyConfirmation(SAMPLE_RECIPE, 'nope', { low: 1, high: 1, unit: 'tsp' })).toThrow();
  });
});
