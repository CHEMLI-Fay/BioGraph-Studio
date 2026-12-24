import { CypherResult } from '../../core/models';

/**
 * How an attempt compares to the reference answer.
 *
 * The verdicts separate the mistakes a learner actually makes: a pattern that matches
 * nothing, a filter that is missing rows, one that keeps too many, and a result that is
 * simply something else. Each one maps to a sentence under `learn.verdict`.
 */
export type Verdict = 'correct' | 'empty' | 'incomplete' | 'extra' | 'different' | 'unchecked';

export interface Grade {
  verdict: Verdict;
  /** Rows the attempt returned, and rows the reference returned. */
  rows: number;
  expected: number;
}

/**
 * One row as a comparable string. Values keep the order of the columns, which is the
 * order the task asks for; column names are left out, so naming `gene` what the
 * reference calls `name` still passes.
 */
function rowKey(row: unknown[]): string {
  return JSON.stringify(row);
}

function counted(rows: unknown[][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = rowKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Whether every row of `rows` appears in `other`, as many times or more. */
function containedIn(rows: Map<string, number>, other: Map<string, number>): boolean {
  for (const [key, count] of rows) {
    if ((other.get(key) ?? 0) < count) {
      return false;
    }
  }
  return true;
}

/**
 * Grade an attempt against the reference result.
 *
 * Rows are compared as a multiset: the order they come back in is Neo4j's business
 * unless the task asks for an order, and a task that asks for one says so in words.
 * A result cut off by the row cap cannot be compared, and says so rather than failing
 * a query that may well be right.
 */
export function grade(attempt: CypherResult, reference: CypherResult): Grade {
  const rows = attempt.rows.length;
  const expected = reference.rows.length;
  if (attempt.truncated || reference.truncated) {
    return { verdict: 'unchecked', rows, expected };
  }
  if (!rows) {
    return { verdict: 'empty', rows, expected };
  }
  const mine = counted(attempt.rows);
  const theirs = counted(reference.rows);
  if (rows === expected && containedIn(mine, theirs)) {
    return { verdict: 'correct', rows, expected };
  }
  if (containedIn(mine, theirs)) {
    return { verdict: 'incomplete', rows, expected };
  }
  if (containedIn(theirs, mine)) {
    return { verdict: 'extra', rows, expected };
  }
  return { verdict: 'different', rows, expected };
}
