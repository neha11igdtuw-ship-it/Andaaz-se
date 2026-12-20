import { parseTranscribeJson } from '@andaaz/core';
import { describe, expect, it } from 'vitest';
import { mimeFor, segmentsToTranscribeJson } from '../src/lib/gemini-transcribe';

describe('segmentsToTranscribeJson', () => {
  it('produces timed words that the existing parser reads', () => {
    const json = segmentsToTranscribeJson([
      { start: 1, end: 3, text: 'ek chammach namak' },
      { start: 3, end: 5, text: 'thoda sa haldi' },
    ]);
    const words = parseTranscribeJson(json);
    expect(words.map((w) => w.text)).toEqual(['ek', 'chammach', 'namak', 'thoda', 'sa', 'haldi']);
    expect(words[0]!.startSec).toBeCloseTo(1, 1);
    expect(words[5]!.endSec).toBeCloseTo(5, 1);
    for (let i = 1; i < words.length; i++) expect(words[i]!.startSec).toBeGreaterThanOrEqual(words[i - 1]!.startSec);
  });

  it('never lets overlapping segments run backwards', () => {
    const words = parseTranscribeJson(
      segmentsToTranscribeJson([
        { start: 0, end: 4, text: 'a b' },
        { start: 2, end: 3, text: 'c d' },
      ]),
    );
    expect(words[2]!.startSec).toBeGreaterThanOrEqual(words[1]!.endSec - 0.01);
  });
});

describe('mimeFor', () => {
  it('maps extensions and defaults to mp4', () => {
    expect(mimeFor('uploads/x/a.webm')).toBe('video/webm');
    expect(mimeFor('uploads/x/a.m4a')).toBe('audio/mp4');
    expect(mimeFor('uploads/x/noext')).toBe('video/mp4');
  });
});
