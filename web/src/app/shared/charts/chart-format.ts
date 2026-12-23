import { numberFormat } from '../numbers';

const COMPACT: Intl.NumberFormatOptions = { notation: 'compact', maximumSignificantDigits: 3 };

/** Digits in full below a million, compact above: 47,031 and 2.25M. */
export function formatCount(value: number): string {
  return numberFormat(Math.abs(value) < 1_000_000 ? {} : COMPACT).format(value);
}

/** Short figures for axis ticks and bar ends: 900, 2K, 526K, 2.25M. */
export function formatCompact(value: number): string {
  return numberFormat(COMPACT).format(value);
}

/** A share as a percentage, with one decimal below 10%: 96%, 8.8%, <0.1%. */
export function formatShare(part: number, whole: number): string {
  const share = whole ? part / whole : 0;
  const percent = numberFormat({ style: 'percent', maximumFractionDigits: share < 0.1 ? 1 : 0 });
  return share > 0 && share < 0.001 ? `<${percent.format(0.001)}` : percent.format(share);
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
