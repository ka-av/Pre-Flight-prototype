import { EVAL_CASES, type EvalCase } from './evalCases';
import type { RuleId, Verdict } from './types';
import { scan } from './verdict';

export interface EvalRow {
  testCase: EvalCase;
  verdict: Verdict;
  fired: RuleId[];
  /** Verdict matches the label and every required rule fired. */
  pass: boolean;
}

export interface EvalReport {
  rows: EvalRow[];
  bugs: number;
  bugsCaught: number;
  bugsHardBlocked: number;
  falseNegatives: number;
  ambiguous: number;
  ambiguousYellow: number;
  clean: number;
  cleanNotGreen: number;
  cleanHardBlocked: number;
}

export function runEvals(cases: EvalCase[] = EVAL_CASES): EvalReport {
  const rows = cases.map((testCase): EvalRow => {
    const result = scan(testCase.code, testCase.language);
    const fired = [...new Set([...result.layer1, ...result.layer2].filter((f) => f.severity !== 'NOTE').map((f) => f.rule))];
    const rulesFired = testCase.mustFire.every((r) => fired.includes(r));
    return { testCase, verdict: result.verdict, fired, pass: result.verdict === testCase.expected && rulesFired };
  });
  const of = (group: EvalCase['group']) => rows.filter((r) => r.testCase.group === group);
  // A bug is caught when the verdict is not GREEN and the expected rule fired.
  const caught = of('bug').filter((r) => r.verdict !== 'GREEN' && r.testCase.mustFire.every((rule) => r.fired.includes(rule)));
  return {
    rows,
    bugs: of('bug').length,
    bugsCaught: caught.length,
    bugsHardBlocked: of('bug').filter((r) => r.verdict === 'RED').length,
    falseNegatives: of('bug').length - caught.length,
    ambiguous: of('ambiguous').length,
    ambiguousYellow: of('ambiguous').filter((r) => r.verdict === 'YELLOW').length,
    clean: of('clean').length,
    cleanNotGreen: of('clean').filter((r) => r.verdict !== 'GREEN').length,
    cleanHardBlocked: of('clean').filter((r) => r.verdict === 'RED').length,
  };
}

export const percent = (n: number, of: number) => `${Math.round((100 * n) / of)}%`;

export function summaryRows(r: EvalReport): Array<{ metric: string; result: string; target: string }> {
  return [
    { metric: 'Critical Bug Recall', result: `${percent(r.bugsCaught, r.bugs)} (${r.bugsCaught}/${r.bugs}, ${r.bugsHardBlocked} hard-blocked)`, target: '100%' },
    { metric: 'False Negative Count', result: String(r.falseNegatives), target: '0' },
    { metric: 'Yellow Flag Rate on Ambiguous Snippets', result: `${percent(r.ambiguousYellow, r.ambiguous)} (${r.ambiguousYellow}/${r.ambiguous})`, target: '100%' },
    { metric: 'False Positive Rate on Clean Snippets', result: `${percent(r.cleanNotGreen, r.clean)} (${r.cleanNotGreen}/${r.clean})`, target: '0%' },
  ];
}
