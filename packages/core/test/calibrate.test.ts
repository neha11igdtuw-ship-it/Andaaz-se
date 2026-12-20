import { describe, expect, it } from 'vitest';
import { calibrate } from '../src/calibrate';

describe('calibrate', () => {
  it('trusts an exact stated quantity', () => {
    const q = calibrate({ stated: { value: 2, unit: 'tbsp' }, ingredientClass: 'oil' });
    expect(q).toMatchObject({ basis: 'stated', low: 2, high: 2, unit: 'tbsp', needsConfirmation: false });
  });

  it('falls back to the linguistic prior when there is no video evidence', () => {
    const q = calibrate({ phrase: 'thoda sa', ingredientClass: 'spice' });
    expect(q).toMatchObject({ basis: 'lexicon', low: 0.25, high: 1, unit: 'tsp' });
    // 0.25-1 tsp is a 4x range: worth asking.
    expect(q.needsConfirmation).toBe(true);
  });

  it('does not ask about a narrow prior', () => {
    const q = calibrate({ phrase: 'thoda sa', ingredientClass: 'salt' });
    expect(q.needsConfirmation).toBe(false);
  });

  it('narrows the prior when video agrees', () => {
    const q = calibrate({
      phrase: 'acha sa',
      ingredientClass: 'oil',
      observation: { estimate: { value: 1.5, unit: 'tbsp' }, confidence: 0.8 },
    });
    expect(q.basis).toBe('video');
    expect(q.unit).toBe('tbsp');
    expect(q.low).toBeGreaterThanOrEqual(1);
    expect(q.high).toBeLessThanOrEqual(4);
    expect(q.needsConfirmation).toBe(false);
    expect(q.confidence).toBeCloseTo(0.8);
  });

  it('works across volume units (katori observation, tbsp prior)', () => {
    // 0.1 katori = 15 ml = 1 tbsp, inside the 1-2 tbsp prior.
    const q = calibrate({
      phrase: 'acha sa',
      ingredientClass: 'oil',
      observation: { estimate: { value: 0.1, unit: 'katori' }, confidence: 0.7 },
    });
    expect(q.basis).toBe('video');
  });

  it('refuses to trust a video estimate that contradicts the prior', () => {
    // "a pinch" of salt, but the video says half a cup.
    const q = calibrate({
      phrase: 'ek chutki',
      ingredientClass: 'salt',
      observation: { estimate: { value: 0.5, unit: 'cup' }, confidence: 0.9 },
    });
    expect(q.basis).toBe('lexicon');
    expect(q.needsConfirmation).toBe(true);
    expect(q.confidence).toBeLessThan(0.55);
  });

  it('ignores a low-confidence video estimate', () => {
    const q = calibrate({
      phrase: 'thoda sa',
      ingredientClass: 'spice',
      observation: { estimate: { value: 1, unit: 'tsp' }, confidence: 0.3 },
    });
    expect(q.basis).toBe('lexicon');
  });

  it('keeps the prior when units are not comparable', () => {
    const q = calibrate({
      phrase: 'thoda sa',
      ingredientClass: 'spice',
      observation: { estimate: { value: 3, unit: 'g' }, confidence: 0.9 },
    });
    expect(q.basis).toBe('lexicon');
    expect(q.needsConfirmation).toBe(true);
  });

  it('handles non-numeric phrases', () => {
    expect(calibrate({ phrase: 'swad anusar', ingredientClass: 'salt' }).display).toBe('To taste');
    expect(calibrate({ phrase: 'mutthi bhar', ingredientClass: 'vegetable' }).display).toBe('A handful');
  });

  it('reports unknown rather than inventing a number', () => {
    const q = calibrate({ ingredientClass: 'spice' });
    expect(q).toMatchObject({ basis: 'unknown', low: null, needsConfirmation: true });
  });

  it('uses video alone when there is no phrase', () => {
    const q = calibrate({
      ingredientClass: 'vegetable',
      observation: { estimate: { value: 2, unit: 'cup' }, confidence: 0.7 },
    });
    expect(q.basis).toBe('video');
    expect(q.low).toBe(1.5);
    expect(q.high).toBe(2.5);
  });

  it('treats a pinch as a pinch for every ingredient class', () => {
    for (const cls of ['liquid', 'dairy', 'vegetable', 'grain', 'other'] as const) {
      const q = calibrate({ phrase: 'ek chutki', ingredientClass: cls });
      expect(q).toMatchObject({ unit: 'tsp', low: 0.1, high: 0.25 });
    }
  });

  it('keeps a weak video estimate as a flagged suggestion when there is no phrase', () => {
    const q = calibrate({ ingredientClass: 'oil', observation: { estimate: { value: 2, unit: 'tbsp' }, confidence: 0.45 } });
    expect(q.basis).toBe('video');
    expect(q.needsConfirmation).toBe(true);
    expect(q.confidence).toBeCloseTo(0.45);
  });

  it('ignores a video estimate below the usable floor', () => {
    const q = calibrate({ ingredientClass: 'oil', observation: { estimate: { value: 2, unit: 'tbsp' }, confidence: 0.3 } });
    expect(q.basis).toBe('unknown');
  });

  it('keeps needsConfirmation consistent with confidence', () => {
    const cases = [
      calibrate({ phrase: 'thoda sa', ingredientClass: 'spice' }),
      calibrate({ phrase: 'thoda sa', ingredientClass: 'salt' }),
      calibrate({ phrase: 'ek chutki', ingredientClass: 'salt', observation: { estimate: { value: 0.5, unit: 'cup' }, confidence: 0.9 } }),
      calibrate({ ingredientClass: 'spice' }),
    ];
    for (const q of cases) expect(q.needsConfirmation).toBe(q.confidence < 0.55);
  });

  it('does not accept a video estimate 6x above the stated prior', () => {
    // "thoda sa" spice is 1/4-1 tsp; 2 tsp is outside even with slack.
    const q = calibrate({ phrase: 'thoda sa', ingredientClass: 'spice', observation: { estimate: { value: 2, unit: 'tsp' }, confidence: 0.9 } });
    expect(q.basis).toBe('lexicon');
    expect(q.needsConfirmation).toBe(true);
  });

  it('trusts video less when it only lands near the prior than when it lands inside it', () => {
    const inside = calibrate({ phrase: 'thoda sa', ingredientClass: 'spice', observation: { estimate: { value: 0.5, unit: 'tsp' }, confidence: 0.9 } });
    const near = calibrate({ phrase: 'thoda sa', ingredientClass: 'spice', observation: { estimate: { value: 1.3, unit: 'tsp' }, confidence: 0.9 } });
    expect(inside.confidence).toBeGreaterThan(near.confidence);
  });
});
