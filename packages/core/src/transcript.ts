import type { Word } from './schemas';

interface TranscribeItem {
  type: 'pronunciation' | 'punctuation';
  start_time?: string;
  end_time?: string;
  alternatives: Array<{ content: string }>;
}

interface TranscribeJson {
  results?: { items?: TranscribeItem[] };
}

/** Flatten an Amazon Transcribe result into timed words (punctuation dropped). */
export function parseTranscribeJson(json: unknown): Word[] {
  const items = (json as TranscribeJson)?.results?.items ?? [];
  const words: Word[] = [];
  for (const item of items) {
    if (item.type !== 'pronunciation' || item.start_time === undefined || item.end_time === undefined) continue;
    const text = item.alternatives[0]?.content;
    if (!text) continue;
    words.push({ text, startSec: Number(item.start_time), endSec: Number(item.end_time) });
  }
  return words;
}

export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Group words into timestamped lines: "[00:14] pehle gajar ko kaddukas kar lo". */
export function transcriptToText(words: Word[], chunkSec = 8): string {
  const lines: string[] = [];
  let chunkStart = -Infinity;
  let current: string[] = [];
  for (const w of words) {
    if (w.startSec - chunkStart >= chunkSec) {
      if (current.length) lines.push(current.join(' '));
      chunkStart = w.startSec;
      current = [`[${formatTimestamp(w.startSec)}]`];
    }
    current.push(w.text);
  }
  if (current.length) lines.push(current.join(' '));
  return lines.join('\n');
}

/** Plain text of the words that start within [startSec, endSec]. */
export function wordsInRange(words: Word[], startSec: number, endSec: number): string {
  return words
    .filter((w) => w.startSec >= startSec && w.startSec <= endSec)
    .map((w) => w.text)
    .join(' ');
}

export function durationOf(words: Word[]): number {
  return words.reduce((max, w) => Math.max(max, w.endSec), 0);
}
