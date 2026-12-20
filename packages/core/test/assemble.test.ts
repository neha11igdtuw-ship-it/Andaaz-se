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

describe('mergeRecipe: matching and cues', () => {
  const mk = (ingredients: unknown[], steps: unknown[] = [{ text: 'Cook.', startSec: 0 }]) =>
    RecipeDraft.parse({ title: 'T', ingredients, steps });
  const win: Window[] = [{ id: 'w1', startSec: 10, endSec: 20, phrases: ['thoda sa'] }];
  const seg = (observations: unknown[], cues: unknown[] = []) => [SegmentAnalysis.parse({ windowId: 'w1', observations, cues })];

  it('does not let "unsalted butter" supply the amount for "salt"', () => {
    const r = mergeRecipe(
      mk([{ name: 'Salt', ingredientClass: 'salt', phrase: 'thoda sa', atSec: 15 }]),
      seg([{ ingredient: 'Unsalted butter', estimate: { value: 1, unit: 'tsp' }, confidence: 0.9 }]),
      win,
    );
    expect(r.ingredients[0]?.quantity.basis).toBe('lexicon');
  });

  it('still matches "carrots" to "Carrots, grated"', () => {
    const r = mergeRecipe(
      mk([{ name: 'Carrots, grated', ingredientClass: 'vegetable', phrase: 'acha sa', atSec: 15 }]),
      seg([{ ingredient: 'carrot', estimate: { value: 0.75, unit: 'cup' }, confidence: 0.8 }]),
      win,
    );
    expect(r.ingredients[0]?.quantity.basis).toBe('video');
  });

  it('lets one observation feed only one ingredient', () => {
    const r = mergeRecipe(
      mk([
        { name: 'Sugar', ingredientClass: 'sweetener', phrase: 'thoda sa', atSec: 14 },
        { name: 'Sugar syrup', ingredientClass: 'sweetener', phrase: 'thoda sa', atSec: 16 },
      ]),
      seg([{ ingredient: 'sugar', estimate: { value: 1.5, unit: 'tsp' }, confidence: 0.9 }]),
      win,
    );
    expect(r.ingredients.filter((i) => i.quantity.basis === 'video')).toHaveLength(1);
  });

  it('attaches every cue that falls within a step, and cues before the first step', () => {
    const r = mergeRecipe(
      mk([], [
        { text: 'First', startSec: 10 },
        { text: 'Second', startSec: 30 },
      ]),
      seg([], [
        { atSec: 5, description: 'early' },
        { atSec: 12, description: 'a' },
        { atSec: 15, description: 'b' },
        { atSec: 31, description: 'c' },
      ]),
      win,
    );
    expect(r.steps[0]?.cue).toBe('early; a; b');
    expect(r.steps[1]?.cue).toBe('c');
  });

  it('always gives a confirmation question options, even with no estimate at all', () => {
    const r = mergeRecipe(mk([{ name: 'Salt', ingredientClass: 'salt', atSec: 5 }]), [], []);
    expect(r.confirmations).toHaveLength(1);
    expect(r.confirmations[0]?.options.length).toBeGreaterThan(0);
  });

  it('keeps Devanagari ingredient ids readable', () => {
    const r = mergeRecipe(mk([{ name: 'गाजर', ingredientClass: 'vegetable', atSec: 5 }]), [], []);
    expect(r.ingredients[0]?.id).toBe('गाजर-1');
  });
});
