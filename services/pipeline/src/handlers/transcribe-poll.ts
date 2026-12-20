import { GetTranscriptionJobCommand } from '@aws-sdk/client-transcribe';
import { transcribe } from '../lib/clients';
import { env } from '../lib/env';
import { jobName, type PipelineInput } from './transcribe-start';

export type PollResult = { status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'; reason?: string };

/** Step 2 (looped by the state machine): has Transcribe finished? */
export async function handler({ recipeId }: PipelineInput): Promise<PollResult> {
  // Gemini transcription finishes inside the start step.
  if (env.transcriber === 'gemini') return { status: 'COMPLETED' };
  const res = await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobName(recipeId) }));
  const status = res.TranscriptionJob?.TranscriptionJobStatus;

  // The state machine routes FAILED to a Fail state carrying this reason; the catch-all records it once.
  if (status === 'FAILED') return { status: 'FAILED', reason: res.TranscriptionJob?.FailureReason ?? 'Transcription failed' };
  return { status: status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS' };
}
