import { StartTranscriptionJobCommand } from '@aws-sdk/client-transcribe';
import { transcribe } from '../lib/clients';
import { env, keys } from '../lib/env';
import { transcribeWithGemini } from '../lib/gemini-transcribe';
import { putJson } from '../lib/objects';
import { getRecipe, patchRecipe } from '../lib/store';

export interface PipelineInput {
  recipeId: string;
}

export const jobName = (id: string) => `andaaz-${id}`;

/** Step 1: start Amazon Transcribe on the uploaded video, with Hindi/English code-switching. */
export async function handler({ recipeId }: PipelineInput): Promise<void> {
  const record = await getRecipe(recipeId);
  if (!record) throw new Error(`Recipe ${recipeId} not found`);

  if (env.transcriber === 'gemini') {
    // Gemini listens to the audio and returns timed text; stored in the same shape Transcribe would produce.
    await putJson(keys.transcriptRaw(recipeId), await transcribeWithGemini(record.videoKey));
    await patchRecipe(recipeId, { status: 'transcribing' }, [], { onlyFrom: ['uploaded', 'transcribing'] });
    return;
  }

  try {
    await transcribe.send(
      new StartTranscriptionJobCommand({
        TranscriptionJobName: jobName(recipeId),
        Media: { MediaFileUri: `s3://${env.bucket}/${record.videoKey}` },
        OutputBucketName: env.bucket,
        OutputKey: keys.transcriptRaw(recipeId),
        IdentifyMultipleLanguages: true,
        LanguageOptions: env.languageOptions as never,
      }),
    );
  } catch (err) {
    // A retried invocation finds its own job already running: that is success, not failure.
    if (!(err instanceof Error && err.name === 'ConflictException')) throw err;
  }
  await patchRecipe(recipeId, { status: 'transcribing' }, [], { onlyFrom: ['uploaded', 'transcribing'] });
}
