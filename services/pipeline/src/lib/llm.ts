import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { ZodType } from 'zod';
import { ssm } from './clients';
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

export const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 90_000;

let cachedKey: Promise<string> | undefined;

/** The Gemini key lives in SSM Parameter Store (SecureString), never in code or CloudFormation. */
export function apiKey(): Promise<string> {
  cachedKey ??= ssm
    .send(new GetParameterCommand({ Name: env.apiKeyParam, WithDecryption: true }))
    .then((r) => {
      if (!r.Parameter?.Value) throw new Error(`SSM parameter ${env.apiKeyParam} is empty`);
      return r.Parameter.Value;
    })
    .catch((err) => {
      cachedKey = undefined;
      throw err;
    });
  return cachedKey;
}

/** Error names match the Step Functions retry list in the CDK stack. */
export function httpError(status: number, body: string): Error {
  const err = new Error(`Gemini API ${status}: ${body.slice(0, 300)}`);
  err.name = status === 429 ? 'ThrottlingException' : status >= 500 ? 'ServiceUnavailableException' : 'ModelRequestError';
  return err;
}

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
}
export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

/** Models tried in order when the preferred one is overloaded (503) or rate limited (429). */
const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-3.5-flash-lite'];

async function generateWith(model: string, system: string, contents: GeminiContent[], maxTokens: number, timeoutMs: number): Promise<string> {
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': await apiKey() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature: 0.1, maxOutputTokens: maxTokens, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((err) => {
    const e = new Error(`Gemini request failed: ${err instanceof Error ? err.message : String(err)}`);
    e.name = 'ModelTimeoutException';
    throw e;
  });
  if (!res.ok) throw httpError(res.status, await res.text());
  const json = (await res.json()) as { candidates?: { content?: { parts?: GeminiPart[] } }[] };
  return (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
}

const RETRIABLE = new Set(['ThrottlingException', 'ServiceUnavailableException', 'ModelTimeoutException']);

export async function generate(system: string, contents: GeminiContent[], maxTokens: number, timeoutMs = REQUEST_TIMEOUT_MS): Promise<string> {
  const models = [env.modelId, ...FALLBACK_MODELS.filter((m) => m !== env.modelId)];
  let lastError: unknown;
  for (const model of models) {
    try {
      return await generateWith(model, system, contents, maxTokens, timeoutMs);
    } catch (err) {
      lastError = err;
      // Only overload-type errors move on to the next model; a bad key or bad request would fail the same way.
      if (!(err instanceof Error && RETRIABLE.has(err.name))) throw err;
    }
  }
  throw lastError;
}

/**
 * Ask the model for JSON and validate it against a schema. One retry, with the
 * validation error fed back, because models usually fix a malformed reply when told why.
 * (Name kept from the Bedrock version so handlers do not change.)
 */
export async function converseJson<T>(opts: ConverseJsonOptions<T>): Promise<T> {
  const { system, text, images = [], schema, maxTokens = 4096 } = opts;

  const contents: GeminiContent[] = [
    {
      role: 'user',
      parts: [
        ...images.map((bytes): GeminiPart => ({ inlineData: { mimeType: 'image/jpeg', data: Buffer.from(bytes).toString('base64') } })),
        { text },
      ],
    },
  ];

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await generate(system, contents, maxTokens);
    try {
      return schema.parse(stripNulls(extractJson(reply)));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      contents.push(
        { role: 'model', parts: [{ text: reply || '{}' }] },
        { role: 'user', parts: [{ text: `That reply was invalid: ${lastError.slice(0, 600)}\nReturn only the corrected JSON object.` }] },
      );
    }
  }
  throw new Error(`Model output failed validation twice: ${lastError.slice(0, 300)}`);
}
