import {
  ANALYZE_SYSTEM,
  SegmentAnalysis,
  analyzePrompt,
  frameTimes,
  wordsInRange,
  type Window,
  type Word,
} from '@andaaz/core';
import { z } from 'zod';
import { converseJson } from '../lib/bedrock';
import { keys } from '../lib/env';
import { getBytes, getJson, listKeys } from '../lib/objects';
import { getRecipe, putSegment } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

const ModelOutput = SegmentAnalysis.omit({ windowId: true, framesUsed: true });

const MAX_FRAMES = 6;

/** Step 6 (one per window, in parallel): read the frames for one window and estimate amounts. */
export async function handler({ recipeId, window }: PipelineInput & { window: Window }): Promise<void> {
  const [record, words] = await Promise.all([getRecipe(recipeId), getJson<Word[]>(keys.transcriptWords(recipeId))]);

  const frameKeys = await listKeys(keys.framePrefix(recipeId, window.id), MAX_FRAMES);
  const images = await Promise.all(frameKeys.map(getBytes));

  // One failed window must not sink the whole recipe: record an empty analysis and carry on.
  let analysis: z.infer<typeof ModelOutput> = { observations: [], cues: [] };
  if (images.length > 0) {
    try {
      analysis = await converseJson({
        system: ANALYZE_SYSTEM,
        text: analyzePrompt({
          window,
          frameTimes: frameTimes(window, images.length),
          spokenText: wordsInRange(words, window.startSec, window.endSec),
          ingredientNames: record?.draft?.ingredients.map((i) => i.name) ?? [],
        }),
        images,
        schema: ModelOutput,
        maxTokens: 1500,
      });
    } catch (err) {
      console.warn(`Window ${window.id} analysis failed`, err);
    }
  }

  await putSegment(recipeId, { windowId: window.id, framesUsed: images.length, ...analysis });
}
