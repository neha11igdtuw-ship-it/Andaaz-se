import { buildWindows, durationOf, findVagueMoments, parseTranscribeJson, type Window } from '@andaaz/core';
import { keys } from '../lib/env';
import { getJson, putJson } from '../lib/objects';
import { patchRecipe } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

/**
 * Step 3: find the vague phrases ("thoda sa") and decide which video moments
 * are worth looking at. The parsed words are cached in S3 for later steps.
 */
export async function handler({ recipeId }: PipelineInput): Promise<{ windows: Window[] }> {
  const raw = await getJson<unknown>(keys.transcriptRaw(recipeId));
  const words = parseTranscribeJson(raw);
  if (words.length === 0) throw new Error('The transcript is empty. Is there speech in the video?');

  const durationSec = durationOf(words);
  const windows = buildWindows(findVagueMoments(words), { durationSec });

  await putJson(keys.transcriptWords(recipeId), words);
  await patchRecipe(recipeId, { status: 'planning', durationSec, windows }, [], { onlyFrom: ['transcribing', 'planning'] });
  return { windows };
}
