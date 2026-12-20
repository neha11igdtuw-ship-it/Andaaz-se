import { describe, expect, it } from 'vitest';
import { matchPhrase } from '../src/lexicon';
import { parseTranscribeJson, transcriptToText } from '../src/transcript';
import { buildWindows, findVagueMoments, frameTimes } from '../src/windows';
import type { Word } from '../src/schemas';

const w = (text: string, startSec: number): Word => ({ text, startSec, endSec: startSec + 0.4 });

describe('lexicon matching', () => {
  it('matches romanised and Devanagari phrases', () => {
    expect(matchPhrase('Thoda sa namak')?.magnitude).toBe('small');
    expect(matchPhrase('थोड़ा सा नमक')?.magnitude).toBe('small');
    expect(matchPhrase('एक चुटकी')?.magnitude).toBe('tiny');
  });

  it('survives nukta and punctuation differences', () => {
    // precomposed U+095C vs decomposed ड + nukta
    expect(matchPhrase('\u0925\u094B\u095C\u093E')?.magnitude).toBe('small');
    expect(matchPhrase('थोड़ा, सा!')?.phrase).toBe('थोड़ा सा');
  });

  it('prefers the longest phrase', () => {
    expect(matchPhrase('thoda sa')?.phrase).toBe('thoda sa');
  });

  it('returns null for unrelated text', () => {
    expect(matchPhrase('gajar ko kaddukas karo')).toBeNull();
  });
});

describe('findVagueMoments', () => {
  const words = [w('ab', 10), w('thoda', 11), w('sa', 11.4), w('elaichi', 12), w('daal', 12.5), w('ek', 30), w('chutki', 30.4), w('namak', 31)];

  it('finds multi-word phrases with timing', () => {
    const moments = findVagueMoments(words);
    expect(moments).toHaveLength(2);
    expect(moments[0]).toMatchObject({ phrase: 'thoda sa', magnitude: 'small', startSec: 11 });
    expect(moments[0]?.endSec).toBeCloseTo(11.8);
    expect(moments[1]).toMatchObject({ phrase: 'ek chutki', magnitude: 'tiny' });
  });
});

describe('buildWindows', () => {
  it('pads, merges close moments and numbers windows', () => {
    const moments = [
      { phrase: 'thoda sa', magnitude: 'small' as const, startSec: 20, endSec: 20.8 },
      { phrase: 'acha sa', magnitude: 'medium' as const, startSec: 24, endSec: 24.8 },
      { phrase: 'ek chutki', magnitude: 'tiny' as const, startSec: 60, endSec: 60.6 },
    ];
    const windows = buildWindows(moments, { padSec: 3, mergeGapSec: 2 });
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({ id: 'w1', startSec: 17, phrases: ['thoda sa', 'acha sa'] });
    expect(windows[0]?.endSec).toBeCloseTo(27.8);
    expect(windows[1]).toMatchObject({ id: 'w2', startSec: 57 });
  });

  it('skips phrases that have no numeric meaning', () => {
    const windows = buildWindows([
      { phrase: 'mutthi bhar', magnitude: 'handful', startSec: 5, endSec: 6 },
      { phrase: 'swad anusar', magnitude: 'taste', startSec: 9, endSec: 10 },
    ]);
    expect(windows).toEqual([]);
  });

  it('clips to the video and respects the cap', () => {
    const moments = Array.from({ length: 20 }, (_, i) => ({
      phrase: 'thoda',
      magnitude: 'small' as const,
      startSec: i * 30,
      endSec: i * 30 + 1,
    }));
    const windows = buildWindows(moments, { maxWindows: 5, durationSec: 100 });
    expect(windows).toHaveLength(5);
    expect(windows[0]?.startSec).toBe(0);
  });
});

describe('frameTimes', () => {
  it('spaces frames evenly and inclusively', () => {
    expect(frameTimes({ startSec: 10, endSec: 16 }, 4)).toEqual([10, 12, 14, 16]);
    expect(frameTimes({ startSec: 10, endSec: 16 }, 1)).toEqual([13]);
  });
});

describe('transcript parsing', () => {
  const json = {
    results: {
      items: [
        { type: 'pronunciation', start_time: '0.1', end_time: '0.5', alternatives: [{ content: 'ab' }] },
        { type: 'pronunciation', start_time: '0.6', end_time: '1.0', alternatives: [{ content: 'thoda' }] },
        { type: 'punctuation', alternatives: [{ content: ',' }] },
        { type: 'pronunciation', start_time: '9.0', end_time: '9.4', alternatives: [{ content: 'sa' }] },
      ],
    },
  };

  it('drops punctuation and keeps timing', () => {
    const words = parseTranscribeJson(json);
    expect(words.map((x) => x.text)).toEqual(['ab', 'thoda', 'sa']);
    expect(words[2]?.startSec).toBe(9);
  });

  it('renders timestamped lines', () => {
    expect(transcriptToText(parseTranscribeJson(json))).toBe('[00:00] ab thoda\n[00:09] sa');
  });

  it('tolerates empty input', () => {
    expect(parseTranscribeJson({})).toEqual([]);
  });
});
