import { matchAt, priorRange, tokenize, type Magnitude } from './lexicon';
import type { Window, Word } from './schemas';

export interface VagueMoment {
  phrase: string;
  magnitude: Magnitude;
  startSec: number;
  endSec: number;
}

/** Scan a transcript for vague quantity phrases ("thoda sa", "ek chutki", ...). */
export function findVagueMoments(words: Word[]): VagueMoment[] {
  const tokens: string[] = [];
  const owner: number[] = []; // token index -> word index
  words.forEach((w, wi) => {
    for (const t of tokenize(w.text)) {
      tokens.push(t);
      owner.push(wi);
    }
  });

  const moments: VagueMoment[] = [];
  for (let i = 0; i < tokens.length; ) {
    const m = matchAt(tokens, i);
    if (!m) {
      i += 1;
      continue;
    }
    const first = words[owner[i] as number] as Word;
    const last = words[owner[i + m.length - 1] as number] as Word;
    moments.push({ phrase: m.phrase, magnitude: m.magnitude, startSec: first.startSec, endSec: last.endSec });
    i += m.length;
  }
  return moments;
}

export interface WindowOptions {
  /** Seconds of context before and after each phrase. */
  padSec?: number;
  /** Merge windows closer together than this. */
  mergeGapSec?: number;
  /** Hard cap, to bound model cost. */
  maxWindows?: number;
  durationSec?: number;
}

/**
 * Build the time ranges worth showing to a vision model.
 * Only magnitudes with a numeric meaning need video; "handful" and "to taste" do not.
 */
export function buildWindows(moments: VagueMoment[], opts: WindowOptions = {}): Window[] {
  const { padSec = 3, mergeGapSec = 2, maxWindows = 12, durationSec = Infinity } = opts;

  const needVideo = moments.filter((m) => priorRange(m.magnitude, 'other') !== null).sort((a, b) => a.startSec - b.startSec);

  const merged: Array<{ startSec: number; endSec: number; phrases: string[] }> = [];
  for (const m of needVideo) {
    const end = Math.min(durationSec, m.endSec + padSec);
    const start = Math.min(Math.max(0, m.startSec - padSec), end);
    if (end <= start) continue; // phrase lies beyond the end of the video
    const prev = merged[merged.length - 1];
    if (prev && start - prev.endSec <= mergeGapSec) {
      prev.endSec = Math.max(prev.endSec, end);
      prev.phrases.push(m.phrase);
    } else {
      merged.push({ startSec: start, endSec: end, phrases: [m.phrase] });
    }
  }

  // Over budget: keep the windows with the most vague phrases (most to learn), then restore time order.
  const kept =
    merged.length > maxWindows
      ? [...merged]
          .sort((a, b) => b.phrases.length - a.phrases.length || a.startSec - b.startSec)
          .slice(0, maxWindows)
          .sort((a, b) => a.startSec - b.startSec)
      : merged;

  return kept.map((w, i) => ({
    id: `w${i + 1}`,
    startSec: round1(w.startSec),
    endSec: round1(w.endSec),
    phrases: w.phrases,
  }));
}

/** Evenly spaced timestamps across a window, inclusive of both ends. */
export function frameTimes(window: Pick<Window, 'startSec' | 'endSec'>, count = 4): number[] {
  if (count <= 1) return [round1((window.startSec + window.endSec) / 2)];
  const step = (window.endSec - window.startSec) / (count - 1);
  return Array.from({ length: count }, (_, i) => round1(window.startSec + i * step));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
