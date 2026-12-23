const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 });
const grouped = new Intl.NumberFormat('en');

/** Digits in full below a million, compact above: 47,031 and 2.25M. */
export function formatCount(value: number): string {
  return Math.abs(value) < 1_000_000 ? grouped.format(value) : compact.format(value);
}

/** Short figures for axis ticks and bar ends: 900, 2K, 526K, 2.25M. */
export function formatCompact(value: number): string {
  return compact.format(value);
}

/** A share as a percentage, with one decimal below 10%: 96%, 8.8%, <0.1%. */
export function formatShare(part: number, whole: number): string {
  const share = whole ? (100 * part) / whole : 0;
  if (share > 0 && share < 0.1) {
    return '<0.1%';
  }
  return `${share < 10 ? Number(share.toFixed(1)) : Math.round(share)}%`;
}

/**
 * Round, evenly spaced ticks from 0 that reach `max`, for counts: 0, 2K, 4K, 6K for 5,300.
 * The step is the smallest whole number among 1, 2, 2.5, 5 and 10 times a power of ten that
 * reaches `max` in at most `count + 1` intervals, which keeps the headroom above `max` small.
 */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) {
    return [0, 1];
  }
  const magnitude = 10 ** Math.floor(Math.log10(max / count));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((multiple) => multiple * magnitude)
      .find(
        (candidate) => Number.isInteger(candidate) && Math.ceil(max / candidate) <= count + 1,
      ) ?? 1;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: top / step + 1 }, (_, index) => index * step);
}
