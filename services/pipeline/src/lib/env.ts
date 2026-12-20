function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

/** Resolved lazily so importing a module never throws (tests, bundling). */
export const env = {
  get table() {
    return required('TABLE_NAME');
  },
  get bucket() {
    return required('BUCKET_NAME');
  },
  get stateMachineArn() {
    return required('STATE_MACHINE_ARN');
  },
  get modelId() {
    return required('LLM_MODEL_ID');
  },
  get apiKeyParam() {
    return required('LLM_API_KEY_PARAM');
  },
  /** 'aws' = Amazon Transcribe; 'gemini' = Gemini listens to the audio (works without Transcribe access). */
  get transcriber(): 'aws' | 'gemini' {
    return process.env.TRANSCRIBER === 'aws' ? 'aws' : 'gemini';
  },
  get languageOptions() {
    return (process.env.TRANSCRIBE_LANGUAGES ?? 'hi-IN,en-IN').split(',');
  },
};

/** Where objects for a recipe live in the bucket. One place, so the layout can change safely. */
export const keys = {
  video: (id: string, filename: string) => `uploads/${id}/${filename.replace(/[^\w.-]+/g, '_')}`,
  transcriptRaw: (id: string) => `transcripts/${id}.json`,
  transcriptWords: (id: string) => `transcripts/${id}.words.json`,
  framePrefix: (id: string, windowId: string) => `frames/${id}/${windowId}/`,
  frame: (id: string, windowId: string, index: number) => `frames/${id}/${windowId}/${index}.jpg`,
};
