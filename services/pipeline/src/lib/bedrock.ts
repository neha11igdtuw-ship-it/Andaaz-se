import { ConverseCommand, type ContentBlock, type Message } from '@aws-sdk/client-bedrock-runtime';
import type { ZodType } from 'zod';
import { bedrock } from './clients';
import { env } from './env';

export interface ConverseJsonOptions<T> {
  system: string;
  text: string;
  /** JPEG frames, in order. */
  images?: Uint8Array[];
  schema: ZodType<T, any, any>;
  maxTokens?: number;
}

/** Models often write `"field": null` for "absent"; our schemas want the key omitted. */
export function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k, stripNulls(v)]),
    );
  }
  return value;
}

/** Pull the first JSON object out of a model reply, tolerating fences and stray prose. */
export function extractJson(raw: string): unknown {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object in model output');
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * Ask the model for JSON and validate it against a schema. One retry, with the
 * validation error fed back, because models usually fix a malformed reply when told why.
 */
export async function converseJson<T>(opts: ConverseJsonOptions<T>): Promise<T> {
  const { system, text, images = [], schema, maxTokens = 4096 } = opts;

  const content: ContentBlock[] = [
    ...images.map((bytes): ContentBlock => ({ image: { format: 'jpeg', source: { bytes } } })),
    { text },
  ];
  const messages: Message[] = [{ role: 'user', content }];

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await bedrock.send(
      new ConverseCommand({
        modelId: env.modelId,
        system: [{ text: system }],
        messages,
        inferenceConfig: { maxTokens, temperature: 0.1 },
      }),
    );
    const reply = (res.output?.message?.content ?? []).map((b) => b.text ?? '').join('');
    try {
      return schema.parse(stripNulls(extractJson(reply)));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      messages.push(
        { role: 'assistant', content: [{ text: reply || '{}' }] },
        { role: 'user', content: [{ text: `That reply was invalid: ${lastError.slice(0, 600)}\nReturn only the corrected JSON object.` }] },
      );
    }
  }
  throw new Error(`Model output failed validation twice: ${lastError.slice(0, 300)}`);
}
