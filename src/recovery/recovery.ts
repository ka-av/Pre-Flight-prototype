import type { Finding, RuleId, ScanResult } from '../engine/types';
import type { SampleOrder } from './sampleOrders';

export type RecoveryCheck = 'UNDERPAID' | 'FULFILLED_TWICE';

/** Bugs that can already have cost money, and the past orders each one points to. */
const CHECK_FOR: Partial<Record<RuleId, RecoveryCheck>> = {
  CLIENT_TRUSTED_AMOUNT: 'UNDERPAID',
  FULFILL_ON_REDIRECT: 'FULFILLED_TWICE',
  MISSING_IDEMPOTENCY: 'FULFILLED_TWICE',
};

export interface RecoveryCase {
  order: SampleOrder;
  /** REVIEW means the data cannot settle it. It is never counted in the total. */
  kind: RecoveryCheck | 'REVIEW';
  atRiskPaise: number;
  reason: string;
  /** The template draft, used when Gemini is off or unavailable. Undefined when a person must decide first. */
  message?: string;
}

export interface RecoveryReport {
  checks: RecoveryCheck[];
  cases: RecoveryCase[];
  checkedOrders: number;
  totalPaise: number;
}

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Checks an AI draft against the order. Returns what is wrong, or undefined if it can be shown. */
export function messageProblem(text: string, { order, kind, atRiskPaise }: RecoveryCase): string | undefined {
  if (!text.trim() || text.length > 1200) return 'length';
  if (!text.includes(order.id)) return 'order ID';
  if (text.split('[payment link]').length !== 2) return 'payment link';
  if (/https?:|www\.|@/i.test(text)) return 'other link or contact';
  const allowed = kind === 'UNDERPAID' ? [atRiskPaise, order.capturedPaise, order.capturedPaise + atRiskPaise] : [atRiskPaise];
  const amounts = [...text.matchAll(/(?:₹|\bRs\.?|\bINR)\s*([\d,]+(?:\.\d{1,2})?)/gi)].map((m) => Math.round(Number(m[1].replace(/,/g, '')) * 100));
  if (amounts.some((a) => !allowed.includes(a))) return 'amount';
  if (kind === 'UNDERPAID' && !amounts.includes(atRiskPaise)) return 'amount owed';
  return undefined;
}

export function checksFor(result: Pick<ScanResult, 'layer1' | 'layer2'>): RecoveryCheck[] {
  const found = [...result.layer1, ...result.layer2].filter((f: Finding) => f.severity !== 'NOTE').map((f) => CHECK_FOR[f.rule]);
  return (['UNDERPAID', 'FULFILLED_TWICE'] as const).filter((c) => found.includes(c));
}

function underpaid(order: SampleOrder): RecoveryCase | undefined {
  if (!order.fulfilments.length) return undefined;
  if (order.catalogPaise === undefined) {
    return { order, kind: 'REVIEW', atRiskPaise: 0, reason: 'No catalog price to compare with. A person needs to check it.' };
  }
  const expected = order.catalogPaise * order.quantity - (order.discountPaise ?? 0);
  const paid = order.capturedPaise - (order.refundedPaise ?? 0);
  // A refund is a decision someone made, so it is not an underpayment.
  if (order.refundedPaise || paid >= expected) return undefined;
  const gap = expected - paid;
  return {
    order,
    kind: 'UNDERPAID',
    atRiskPaise: gap,
    reason: `Paid ${rupees(paid)} of ${rupees(expected)}.`,
    message:
      `Hi ${order.customer},\n\nThank you for your order ${order.id} (${order.item}). Because of an error in our checkout, you were charged ${rupees(paid)} instead of ${rupees(expected)}.\n\n` +
      `You can pay the remaining ${rupees(gap)} here: [payment link]. If you would rather return the item, reply to this message and we will arrange a free pickup and refund what you paid.\n\nWe are sorry for the mix-up.`,
  };
}

function fulfilledTwice(order: SampleOrder): RecoveryCase | undefined {
  const sent = order.fulfilments.filter((f) => !f.replacement);
  if (sent.length < 2) return undefined;
  const repeats = sent.length - 1;
  const reason = sent.some((f) => f.by === 'redirect') ? 'Shipped by the browser redirect and again by the webhook.' : 'The same webhook event shipped it more than once.';
  if (order.catalogPaise === undefined) return { order, kind: 'REVIEW', atRiskPaise: 0, reason: `${reason} No catalog price to value it.` };
  return {
    order,
    kind: 'FULFILLED_TWICE',
    atRiskPaise: order.catalogPaise * order.quantity * repeats,
    reason,
    message:
      `Hi ${order.customer},\n\nBecause of an error on our side, your order ${order.id} (${order.item}) was sent more than once. You were charged for one order only.\n\n` +
      `If an extra parcel has arrived, reply with a time that suits you and we will collect it for free. If you would like to keep it, you can pay for it here: [payment link].\n\nWe are sorry for the trouble.`,
  };
}

/** Compares past orders with what should have been paid and shipped. Plain arithmetic, no AI. */
export function findRecoverable(orders: SampleOrder[], checks: RecoveryCheck[]): RecoveryReport {
  const cases = orders
    .flatMap((o) => [checks.includes('UNDERPAID') ? underpaid(o) : undefined, checks.includes('FULFILLED_TWICE') ? fulfilledTwice(o) : undefined])
    .filter((c): c is RecoveryCase => !!c)
    .sort((a, b) => b.atRiskPaise - a.atRiskPaise);
  return { checks, cases, checkedOrders: checks.length ? orders.length : 0, totalPaise: cases.reduce((sum, c) => sum + c.atRiskPaise, 0) };
}
