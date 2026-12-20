import { z } from 'zod';
import { apiKey, extractJson, generate, httpError, type GeminiContent } from './llm';
import { getBytes, objectSize } from './objects';

const UPLOAD_URL = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
const FILES_URL = 'https://generativelanguage.googleapis.com/v1beta';
/** Requests above ~20 MB must go through the Files API. Stay well under. */
const INLINE_LIMIT = 14 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export const mimeFor = (key: string) => MIME_BY_EXT[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'video/mp4';

const Segments = z.object({
  segments: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string() })),
});

const SYSTEM = `You transcribe cooking videos spoken in Hindi, English or a mix (Hinglish).
Write exactly what is said, in Roman letters (Hinglish), keeping numbers and measures as spoken ("ek chammach", "2 cups", "thoda sa").
Split into short segments of about 3 to 10 words. Give each segment start and end in seconds from the start of the recording, as numbers.
Reply with only JSON: {"segments":[{"start":0.0,"end":2.4,"text":"..."}]}. Skip music and silence. Never invent speech.`;

async function uploadFile(bytes: Uint8Array, mimeType: string): Promise<{ name: string; uri: string }> {
  const key = await apiKey();
  const start = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'andaaz-upload' } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!start.ok) throw httpError(start.status, await start.text());
  const url = start.headers.get('x-goog-upload-url');
  if (!url) throw new Error('Gemini Files API gave no upload URL');

  const done = await fetch(url, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'content-length': String(bytes.byteLength) },
    body: bytes,
    signal: AbortSignal.timeout(180_000),
  });
  if (!done.ok) throw httpError(done.status, await done.text());
  const file = ((await done.json()) as { file: { name: string; uri: string; state?: string } }).file;

  // Video needs a moment to be processed before it can be used.
  let state = file.state;
  for (let i = 0; i < 40 && state && state !== 'ACTIVE'; i++) {
    if (state === 'FAILED') throw new Error('Gemini could not process the media file');
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${FILES_URL}/${file.name}`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20_000) });
    state = ((await res.json()) as { state?: string }).state;
  }
  return { name: file.name, uri: file.uri };
}

async function deleteFile(name: string): Promise<void> {
  await fetch(`${FILES_URL}/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': await apiKey() } }).catch(() => undefined);
}

/** Spread each segment's words evenly over its time span (character-weighted). */
export function segmentsToTranscribeJson(segments: { start: number; end: number; text: string }[]) {
  const items: unknown[] = [];
  let lastEnd = 0;
  for (const seg of segments) {
    const words = seg.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const start = Math.max(seg.start, lastEnd);
    const end = Math.max(seg.end, start + 0.1 * words.length);
    const total = words.reduce((n, w) => n + w.length + 1, 0);
    let t = start;
    for (const w of words) {
      const dur = ((w.length + 1) / total) * (end - start);
      items.push({
        type: 'pronunciation',
        start_time: t.toFixed(2),
        end_time: (t + dur).toFixed(2),
        alternatives: [{ content: w, confidence: '1.0' }],
      });
      t += dur;
    }
    lastEnd = end;
  }
  return { results: { items } };
}

/** Transcribe a stored video/audio with Gemini. Returns an Amazon-Transcribe-shaped result so later steps are unchanged. */
export async function transcribeWithGemini(videoKey: string) {
  const mimeType = mimeFor(videoKey);
  const size = (await objectSize(videoKey)) ?? 0;
  const bytes = await getBytes(videoKey);

  let uploaded: { name: string; uri: string } | undefined;
  let media: GeminiContent['parts'][number];
  if (size <= INLINE_LIMIT) {
    media = { inlineData: { mimeType, data: Buffer.from(bytes).toString('base64') } };
  } else {
    uploaded = await uploadFile(bytes, mimeType);
    media = { fileData: { mimeType, fileUri: uploaded.uri } };
  }

  try {
    const contents: GeminiContent[] = [{ role: 'user', parts: [media, { text: 'Transcribe this recording with timestamps.' }] }];
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await generate(SYSTEM, contents, 16384, 240_000);
      try {
        const parsed = Segments.parse(extractJson(reply));
        if (!parsed.segments.length) throw new Error('No speech found in the recording');
        return segmentsToTranscribeJson(parsed.segments);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        contents.push(
          { role: 'model', parts: [{ text: reply || '{}' }] },
          { role: 'user', parts: [{ text: `Invalid: ${lastError.slice(0, 400)}\nReturn only the corrected JSON.` }] },
        );
      }
    }
    throw new Error(`Transcript failed validation: ${lastError.slice(0, 300)}`);
  } finally {
    if (uploaded) await deleteFile(uploaded.name);
  }
}

