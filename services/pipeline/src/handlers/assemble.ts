import { mergeRecipe } from '@andaaz/core';
import { getRecipe, listSegments, patchRecipe } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

/** Step 7: merge the transcript draft with the video analysis and calibrate quantities. */
export async function handler({ recipeId }: PipelineInput): Promise<void> {
  const record = await getRecipe(recipeId);
  if (!record?.draft) throw new Error(`Recipe ${recipeId} has no draft to assemble`);

  await patchRecipe(recipeId, { status: 'assembling' }, [], { onlyFrom: ['drafting', 'analyzing', 'assembling'] });
  const segments = await listSegments(recipeId);
  const recipe = mergeRecipe(record.draft, segments, record.windows ?? []);
  await patchRecipe(recipeId, { status: 'done', recipe }, [], { onlyFrom: ['assembling', 'done'] });
}
