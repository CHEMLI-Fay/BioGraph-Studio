import { describe, expect, it } from 'vitest';

import { CypherResult } from '../../core/models';
import { grade } from './grading';

function result(rows: unknown[][], truncated = false): CypherResult {
  return {
    columns: rows[0]?.map((_, index) => `c${index}`) ?? [],
    rows,
    truncated,
    elapsed_ms: 1,
    warnings: [],
    graph: { nodes: [], edges: [] },
  };
}

const reference = result([['a'], ['b'], ['c']]);

describe('grade', () => {
  it('passes the same rows in another order', () => {
    expect(grade(result([['c'], ['a'], ['b']]), reference)).toEqual({
      verdict: 'correct',
      rows: 3,
      expected: 3,
    });
  });

  it('passes rows whose columns are named differently', () => {
    const renamed = { ...result([['a'], ['b'], ['c']]), columns: ['gene'] };
    expect(grade(renamed, reference).verdict).toBe('correct');
  });

  it('calls a pattern that matches nothing empty', () => {
    expect(grade(result([]), reference).verdict).toBe('empty');
  });

  it('calls a subset of the rows incomplete', () => {
    expect(grade(result([['a'], ['b']]), reference)).toEqual({
      verdict: 'incomplete',
      rows: 2,
      expected: 3,
    });
  });

  it('calls a superset extra', () => {
    expect(grade(result([['a'], ['b'], ['c'], ['d']]), reference).verdict).toBe('extra');
  });

  it('calls rows that are neither different', () => {
    expect(grade(result([['a'], ['x']]), reference).verdict).toBe('different');
  });

  it('counts a repeated row, so a missing DISTINCT does not pass', () => {
    expect(grade(result([['a'], ['a'], ['b']]), reference).verdict).toBe('different');
  });

  it('compares every value of a row, not only the first', () => {
    const pairs = result([
      ['a', 1],
      ['b', 2],
    ]);
    const swapped = result([
      ['a', 2],
      ['b', 1],
    ]);
    expect(grade(swapped, pairs).verdict).toBe('different');
  });

  it('checks nothing when either result was cut off by the row cap', () => {
    expect(grade(result([['a']], true), reference).verdict).toBe('unchecked');
    expect(grade(result([['a']]), result([['a']], true)).verdict).toBe('unchecked');
  });
});
