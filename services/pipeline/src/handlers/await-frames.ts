import { patchRecipe } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

/**
 * Step 5: park the execution until the browser has uploaded frames.
 * Invoked with a task token (waitForTaskToken); the API's `frames-ready`
 * route resumes the execution with SendTaskSuccess.
 */
export async function handler({ recipeId, taskToken }: PipelineInput & { taskToken: string }): Promise<void> {
  await patchRecipe(recipeId, { status: 'awaiting_frames', taskToken }, [], { onlyFrom: ['drafting', 'awaiting_frames'] });
}
