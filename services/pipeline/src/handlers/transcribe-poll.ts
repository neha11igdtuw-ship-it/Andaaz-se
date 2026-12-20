import { GetTranscriptionJobCommand } from '@aws-sdk/client-transcribe';
import { transcribe } from '../lib/clients';
import { patchRecipe } from '../lib/store';
import { jobName, type PipelineInput } from './transcribe-start';

export type PollResult = { status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' };

/** Step 2 (looped by the state machine): has Transcribe finished? */
export async function handler({ recipeId }: PipelineInput): Promise<PollResult> {
  const res = await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobName(recipeId) }));
  const status = res.TranscriptionJob?.TranscriptionJobStatus;

  if (status === 'FAILED') {
    await patchRecipe(recipeId, { status: 'failed', error: res.TranscriptionJob?.FailureReason ?? 'Transcription failed' });
    return { status: 'FAILED' };
  }
  return { status: status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS' };
}
