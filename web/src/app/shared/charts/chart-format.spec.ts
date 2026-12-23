import { formatCompact, formatCount, formatShare, niceTicks } from './chart-format';

describe('chart formats', () => {
  it('writes counts in full below a million and compactly above', () => {
    expect(formatCount(47031)).toBe('47,031');
    expect(formatCount(2250197)).toBe('2.25M');
    expect(formatCompact(526407)).toBe('526K');
  });

  it('gives shares one decimal below ten percent', () => {
    expect(formatShare(45158, 47031)).toBe('96%');
    expect(formatShare(88, 1000)).toBe('8.8%');
    expect(formatShare(50, 1000)).toBe('5%');
    expect(formatShare(1, 10000)).toBe('<0.1%');
    expect(formatShare(0, 0)).toBe('0%');
  });
});

describe('niceTicks', () => {
  it('covers the maximum with round steps', () => {
    expect(niceTicks(5300)).toEqual([0, 2000, 4000, 6000]);
    expect(niceTicks(10062)).toEqual([0, 2500, 5000, 7500, 10000, 12500]);
    expect(niceTicks(20000)).toEqual([0, 5000, 10000, 15000, 20000]);
  });

  it('never steps below one for small counts', () => {
    expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});
