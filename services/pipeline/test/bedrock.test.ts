import { describe, expect, it } from 'vitest';
import { extractJson, stripNulls } from '../src/lib/bedrock';

describe('extractJson', () => {
  it('parses a bare object', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it('tolerates code fences and surrounding prose', () => {
    expect(extractJson('Sure! ```json\n{"a":{"b":2}}\n``` hope that helps')).toEqual({ a: { b: 2 } });
  });

  it('throws when there is no object', () => {
    expect(() => extractJson('no json here')).toThrow();
  });
});

describe('stripNulls', () => {
  it('removes null fields at any depth but keeps other falsy values', () => {
    expect(stripNulls({ a: null, b: 0, c: '', d: [{ e: null, f: 1 }], g: { h: null } })).toEqual({ b: 0, c: '', d: [{ f: 1 }], g: {} });
  });
});
