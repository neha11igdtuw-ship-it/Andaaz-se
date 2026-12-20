import { patchRecipe } from '../lib/store';
import type { PipelineInput } from './transcribe-start';

interface FailureInput extends PipelineInput {
  error?: { Error?: string; Cause?: string };
}

/** Catch-all: record why the execution failed so the UI can show it. */
export async function handler({ recipeId, error }: FailureInput): Promise<void> {
  const cause = error?.Cause ?? error?.Error ?? 'Unknown error';
  let message = cause;
  try {
    // Lambda errors arrive as a JSON string with an errorMessage field.
    message = (JSON.parse(cause) as { errorMessage?: string }).errorMessage ?? cause;
  } catch {
    /* not JSON: use as is */
  }
  await patchRecipe(recipeId, { status: 'failed', error: message.slice(0, 500) }, ['taskToken']);
}
