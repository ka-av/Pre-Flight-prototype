import { describe, expect, it } from 'vitest';
import { scan } from '../engine/verdict';
import type { Language } from '../engine/types';
import { PRESETS } from '../presets';
import { checksFor, findRecoverable, rupees, type RecoveryCheck } from './recovery';
import { SAMPLE_ORDERS, type SampleOrder } from './sampleOrders';

const BOTH: RecoveryCheck[] = ['UNDERPAID', 'FULFILLED_TWICE'];
const presetChecks = (id: string, lang: Language) => checksFor(scan(PRESETS.find((p) => p.id === id)!.code[lang], lang));
const order = (over: Partial<SampleOrder>): SampleOrder => ({
  id: 'T-1', customer: 'Test', item: 'Item', catalogPaise: 10000, capturedPaise: 10000, quantity: 1, fulfilments: [{ by: 'webhook', eventId: 'e1' }], ...over,
});

describe('which past orders a scan points to', () => {
  it.each(['node', 'python'] as const)('checks both problems for the default preset (%s)', (lang) => {
    expect(presetChecks('free-item', lang)).toEqual(BOTH);
  });
  it.each(['node', 'python'] as const)('checks for repeats when retry safety is unproven (%s)', (lang) => {
    expect(presetChecks('ambiguous', lang)).toEqual(['FULFILLED_TWICE']);
  });
  it.each(['node', 'python'] as const)('has nothing to check for safe code (%s)', (lang) => {
    expect(presetChecks('safe', lang)).toEqual([]);
  });
});

describe('sample orders', () => {
  const report = findRecoverable(SAMPLE_ORDERS, BOTH);
  it('finds exactly the affected orders, largest first', () => {
    expect(report.cases.map((c) => [c.order.id, c.kind, c.atRiskPaise])).toEqual([
      ['SAMPLE-1005', 'FULFILLED_TWICE', 799900],
      ['SAMPLE-1001', 'UNDERPAID', 499800],
      ['SAMPLE-1003', 'FULFILLED_TWICE', 349900],
      ['SAMPLE-1006', 'UNDERPAID', 251910],
      ['SAMPLE-1009', 'REVIEW', 0],
    ]);
    expect(report.totalPaise).toBe(1901510);
    expect(rupees(report.totalPaise)).toBe('₹19,015.10');
  });
  it('drafts a message for each confirmed case only', () => {
    for (const c of report.cases) expect(!!c.message).toBe(c.kind !== 'REVIEW');
  });
  it('checks nothing without a matching bug', () => {
    expect(findRecoverable(SAMPLE_ORDERS, [])).toMatchObject({ cases: [], checkedOrders: 0, totalPaise: 0 });
  });
  it('runs only the check the bug calls for', () => {
    expect(findRecoverable(SAMPLE_ORDERS, ['FULFILLED_TWICE']).cases.every((c) => c.kind === 'FULFILLED_TWICE')).toBe(true);
  });
});

describe('orders that must not be flagged', () => {
  it.each<[string, Partial<SampleOrder>]>([
    ['a coupon', { discountPaise: 2000, capturedPaise: 8000 }],
    ['a refund', { refundedPaise: 10000 }],
    ['an unshipped order', { capturedPaise: 100, fulfilments: [] }],
    ['a deliberate replacement', { fulfilments: [{ by: 'webhook', eventId: 'e1' }, { by: 'webhook', replacement: true }] }],
    ['more than one item', { quantity: 2, capturedPaise: 20000 }],
  ])('%s', (_, over) => {
    expect(findRecoverable([order(over)], BOTH).cases).toEqual([]);
  });
  it('counts an order with both problems once for each', () => {
    const r = findRecoverable([order({ capturedPaise: 100, fulfilments: [{ by: 'redirect' }, { by: 'webhook', eventId: 'e1' }] })], BOTH);
    expect(r.totalPaise).toBe(9900 + 10000);
  });
});
