import type { Recipe } from './schemas';

/** Fixture used by tests and by the UI's offline mock mode. */
export const SAMPLE_RECIPE: Recipe = {
  title: 'Dadi ka Gajar Halwa',
  language: 'hi',
  ingredients: [
    {
      id: 'gajar-1',
      name: 'Carrots, grated',
      ingredientClass: 'vegetable',
      atSec: 6,
      quantity: { low: 4, high: 4, unit: 'cup', display: '4 cup', basis: 'stated', confidence: 0.95, needsConfirmation: false },
    },
    {
      id: 'ghee-2',
      name: 'Ghee',
      ingredientClass: 'oil',
      phrase: 'acha sa',
      atSec: 22,
      quantity: { low: 1.5, high: 2, unit: 'tbsp', display: '1½–2 tbsp', basis: 'video', confidence: 0.78, needsConfirmation: false },
    },
    {
      id: 'elaichi-3',
      name: 'Cardamom powder',
      ingredientClass: 'spice',
      phrase: 'thoda sa',
      atSec: 71,
      quantity: { low: 0.25, high: 1, unit: 'tsp', display: '¼–1 tsp', basis: 'lexicon', confidence: 0.5, needsConfirmation: true },
    },
    {
      id: 'sugar-4',
      name: 'Sugar',
      ingredientClass: 'sweetener',
      phrase: 'swad anusar',
      atSec: 58,
      quantity: { low: null, high: null, unit: null, display: 'To taste', basis: 'lexicon', confidence: 0.9, needsConfirmation: false },
    },
  ],
  steps: [
    { index: 1, text: 'Grate the carrots and keep them aside.', startSec: 4 },
    { index: 2, text: 'Heat ghee in a heavy kadhai and add the carrots.', startSec: 20 },
    {
      index: 3,
      text: 'Cook on medium heat, stirring often.',
      startSec: 34,
      cue: 'Until the carrots turn glassy and the water dries up (seen: carrots shrunk and glossy)',
    },
    { index: 4, text: 'Add sugar, then cardamom powder. Mix well.', startSec: 58 },
  ],
  confirmations: [
    {
      ingredientId: 'elaichi-3',
      question: 'How much Cardamom powder? You heard "thoda sa".',
      options: [
        { label: '¼ tsp', low: 0.25, high: 0.25, unit: 'tsp' },
        { label: '⅔ tsp', low: 0.63, high: 0.63, unit: 'tsp' },
        { label: '1 tsp', low: 1, high: 1, unit: 'tsp' },
      ],
    },
  ],
};
