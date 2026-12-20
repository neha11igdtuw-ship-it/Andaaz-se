import { DRAFT_SYSTEM, RecipeDraft, draftPrompt, transcriptToText, type Word } from '@andaaz/core';
import { converseJson } from '../lib/bedrock';
import { keys } from '../lib/env';
import { getJson } from '../lib/objects';
import { patchRecipe } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

/** Step 4: transcript-only recipe. This alone is already a usable result if video analysis is skipped. */
export async function handler({ recipeId }: PipelineInput): Promise<void> {
  await patchRecipe(recipeId, { status: 'drafting' }, [], { onlyFrom: ['planning', 'drafting'] });
  const words = await getJson<Word[]>(keys.transcriptWords(recipeId));

  const draft = await converseJson({
    system: DRAFT_SYSTEM,
    text: draftPrompt(transcriptToText(words)),
    schema: RecipeDraft,
    maxTokens: 6000,
  });
  await patchRecipe(recipeId, { draft });
}
