import { StartTranscriptionJobCommand } from '@aws-sdk/client-transcribe';
import { transcribe } from '../lib/clients';
import { env, keys } from '../lib/env';
import { getRecipe, patchRecipe } from '../lib/store';

export interface PipelineInput {
  recipeId: string;
}

export const jobName = (id: string) => `andaaz-${id}`;

/** Step 1: start Amazon Transcribe on the uploaded video, with Hindi/English code-switching. */
export async function handler({ recipeId }: PipelineInput): Promise<void> {
  const record = await getRecipe(recipeId);
  if (!record) throw new Error(`Recipe ${recipeId} not found`);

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
  await patchRecipe(recipeId, { status: 'transcribing' });
}
