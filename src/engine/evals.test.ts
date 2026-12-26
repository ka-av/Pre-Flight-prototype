import { afterAll, describe, expect, it } from 'vitest';
import { EVAL_CASES } from './evalCases';
import { runEvals, summaryRows } from './evalRunner';

const report = runEvals();

describe('eval benchmark: 15 labelled snippets', () => {
  it('has 8 bugs, 3 ambiguous and 4 clean snippets', () => {
    expect([report.bugs, report.ambiguous, report.clean]).toEqual([8, 3, 4]);
    expect(new Set(EVAL_CASES.map((c) => c.language))).toEqual(new Set(['node', 'python']));
  });

  it.each(report.rows.map((r) => [r.testCase.id, r.testCase.title, r] as const))('%s %s', (_id, _title, row) => {
    expect(row.verdict).toBe(row.testCase.expected);
    for (const rule of row.testCase.mustFire) expect(row.fired).toContain(rule);
  });

  it('meets every target', () => {
    expect(report.falseNegatives).toBe(0);
    expect(report.bugsCaught).toBe(report.bugs);
    expect(report.ambiguousYellow).toBe(report.ambiguous);
    expect(report.cleanHardBlocked).toBe(0);
    expect(report.cleanNotGreen).toBe(0);
  });
});

afterAll(() => {
  const cases = report.rows.map((r) => ({
    '#': r.testCase.id,
    stack: r.testCase.language,
    case: r.testCase.title,
    expected: r.testCase.expected,
    actual: r.verdict,
    pass: r.pass ? 'yes' : 'NO',
  }));
  process.stdout.write('\nRazorpay Pre-Flight evals (simulated mode)\n');
  console.table(cases);
  console.table(summaryRows(report));
});
