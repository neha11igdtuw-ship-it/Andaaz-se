import type { Unit } from './schemas';

const FRACTIONS: Array<[number, string]> = [
  [0.125, '⅛'],
  [0.25, '¼'],
  [1 / 3, '⅓'],
  [0.5, '½'],
  [2 / 3, '⅔'],
  [0.75, '¾'],
];

/** 0.25 -> "¼", 1.5 -> "1½", 3 -> "3". */
export function formatNumber(n: number): string {
  const whole = Math.floor(n);
  const frac = n - whole;
  if (frac < 0.06) return String(whole);
  if (frac > 0.94) return String(whole + 1);
  const best = FRACTIONS.reduce((a, c) => (Math.abs(c[0] - frac) < Math.abs(a[0] - frac) ? c : a));
  if (Math.abs(best[0] - frac) < 0.06) return `${whole || ''}${best[1]}`;
  return n.toFixed(1).replace(/\.0$/, '');
}

const UNIT_LABEL: Record<Unit, string> = {
  tsp: 'tsp',
  tbsp: 'tbsp',
  cup: 'cup',
  katori: 'katori',
  ml: 'ml',
  g: 'g',
  pinch: 'pinch',
  handful: 'handful',
  piece: 'piece',
};

export function formatRange(low: number, high: number, unit: Unit): string {
  const label = UNIT_LABEL[unit];
  const a = formatNumber(low);
  const b = formatNumber(high);
  return a === b ? `${a} ${label}` : `${a}–${b} ${label}`;
}
