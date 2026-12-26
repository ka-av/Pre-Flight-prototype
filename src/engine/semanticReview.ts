/**
 * Layer 2, simulated mode: a local analyzer for payment logic.
 *
 * It fails closed. GREEN is only possible when `missing` is empty, meaning the
 * code shows positive evidence for every item on the checklist.
 */
import { list } from './deterministicRules';
import { lineAt } from './lexer';
import { dedupe, makeFinding } from './ruleCatalog';
import { buildProgram, FULFIL, findIn, opaqueCalls, ORDER_CREATE, type Program, type Route } from './routes';
import { comparisons, isEnforced, orderIdOrigin, secretOrigin, signatureChecks } from './trace';
import type { Finding, Language, RuleId } from './types';

export interface SemanticReview {
  findings: Finding[];
  evidence: string[];
}

/** Evidence from one route is dropped when another route breaks the same rule. */
const EVIDENCE_FOR: Record<string, RuleId[]> = {
  'Browser-facing routes do not fulfil orders': ['FULFILL_ON_REDIRECT'],
  'Checkout signature uses the stored order ID': ['CLIENT_ORDER_ID'],
  'Retries are deduplicated on x-razorpay-event-id': ['MISSING_IDEMPOTENCY'],
  'Fulfilment waits for a captured payment': ['UNCAPTURED_EVENT'],
  'Bad signatures are rejected with a timing-safe comparison': ['NON_CONSTANT_TIME_COMPARE'],
  'Bad signatures are rejected': ['MISSING_SIGNATURE_CHECK', 'NON_CONSTANT_TIME_COMPARE'],
  'Each signature uses its own secret': ['WRONG_SECRET_SCOPE'],
};

export function runSemanticReview(code: string, language: Language): SemanticReview {
  const p = buildProgram(code, language);
  const findings: Finding[] = [];
  const evidence: string[] = [];
  const payment = p.routes.filter((r) => r.role !== 'other');

  if (!payment.length && !ORDER_CREATE.test(p.code)) {
    return {
      findings: [
        makeFinding('INSUFFICIENT_CONTEXT', 'YELLOW', 1, code.trim() ? 'No Razorpay order, callback or webhook handler was recognised in this code.' : 'There is no code to review.', {
          title: 'No payment code recognised',
          blastRadius: 'An empty result could be mistaken for approval, so the reviewer refuses to pass it.',
        }),
      ],
      evidence,
    };
  }

  for (const route of payment) {
    if (route.role === 'webhook') reviewWebhook(p, route, findings, evidence);
    else reviewClientRoute(p, route, findings, evidence);
    reviewComparison(p, route, findings, evidence);
    reviewSecret(p, route, findings, evidence);
    reviewContext(p, route, findings);
  }

  if (!payment.some((r) => r.role === 'webhook')) {
    const line = payment[0] ? lineAt(p.source, payment[0].at) : 1;
    findings.push(
      makeFinding('INSUFFICIENT_CONTEXT', 'YELLOW', line, 'No webhook handler is shown, so there is no way to confirm how paid orders are fulfilled.', {
        title: 'No fulfilment path visible',
        blastRadius: 'If fulfilment relies on the browser alone, customers who close the tab after paying never get their order.',
        fixHint: 'Add the payment.captured webhook handler to the scan, or confirm it exists and sign off.',
      }),
    );
  }
  const found = dedupe(findings);
  const contradicted = (text: string) => found.some((f) => f.severity !== 'NOTE' && EVIDENCE_FOR[text]?.includes(f.rule));
  return { findings: found, evidence: [...new Set(evidence)].filter((text) => !contradicted(text)) };
}

const line = (p: Program, index: number) => lineAt(p.source, index);

function reviewClientRoute(p: Program, route: Route, findings: Finding[], evidence: string[]) {
  const fulfil = findIn(p, route, FULFIL)[0];
  if (fulfil) {
    findings.push(
      makeFinding('FULFILL_ON_REDIRECT', 'YELLOW', line(p, fulfil.index), `${route.path} is called by the customer's browser, and it marks the order as paid or fulfilled.`),
    );
  } else evidence.push('Browser-facing routes do not fulfil orders');

  if (route.role !== 'callback') return;
  for (const check of signatureChecks(p, route)) {
    const origin = orderIdOrigin(p, check, route);
    if (origin === 'client')
      findings.push(makeFinding('CLIENT_ORDER_ID', 'YELLOW', line(p, check.call.at), 'The order ID being signed is read from the request instead of the order stored on the server.'));
    else if (origin === 'unknown')
      findings.push(makeFinding('CLIENT_ORDER_ID', 'YELLOW', line(p, check.call.at), 'Cannot tell whether the order ID being signed is the one stored on the server.', { title: 'Cannot confirm the order ID is trusted' }));
    else evidence.push('Checkout signature uses the stored order ID');
  }
}

const EVENT_ID = /x-razorpay-event-id/i;
const ATOMIC_CLAIM =
  /ON\s+CONFLICT|INSERT\s+(OR\s+)?IGNORE|on_conflict_do_nothing|\bsetnx\b|\bset_?nx\s*\(|\bnx\s*[:=]\s*(true|True)|['"]NX['"]|IntegrityError|UniqueViolation|DuplicateKeyError|P2002|\b11000\b|23505|ER_DUP_ENTRY/i;
const CLAIM_CHECKED =
  /rowcount|rowsAffected|affectedRows|RETURNING|IntegrityError|UniqueViolation|DuplicateKeyError|P2002|\b11000\b|23505|ER_DUP_ENTRY|\bif\s*\(?\s*(!|not\b)|===?\s*(null|1|['"]OK['"])|\bis\s+None\b/i;

function reviewWebhook(p: Program, route: Route, findings: Finding[], evidence: string[]) {
  const fulfil = findIn(p, route, FULFIL)[0];
  const eventId = findIn(p, route, EVENT_ID)[0];
  const opaque = opaqueCalls(p, route);

  if (!eventId) {
    findings.push(
      fulfil || !opaque.length
        ? makeFinding('MISSING_IDEMPOTENCY', 'YELLOW', line(p, fulfil?.index ?? route.at), `${route.path} never reads the x-razorpay-event-id header, so a retry looks like a new payment.`)
        : makeFinding('MISSING_IDEMPOTENCY', 'YELLOW', line(p, opaque[0].at), `x-razorpay-event-id is not read here, and ${opaque[0].name}() is not shown, so duplicate handling cannot be confirmed.`, {
            title: 'Cannot verify idempotency from partial context',
          }),
    );
  } else {
    const claims = findIn(p, route, ATOMIC_CLAIM);
    const variable = p.bare.slice(p.bare.lastIndexOf('\n', eventId.index) + 1, eventId.index).match(/([\w$]+)\s*=[^=]/)?.[1];
    const used = variable ? findIn(p, route, new RegExp(`(?<![\\w$])${variable.replace(/\$/g, '\\$&')}(?![\\w$])`), 'bare').some((m) => Math.abs(m.index - eventId.index) > variable.length + 3 && !isGuardOnly(p, m.index)) : claims.length > 0;
    const routeText = route.reach.map(([a, b]) => p.code.slice(a, b)).join('\n');
    if (!claims.length || !used) {
      const lookup = /\b(find\w*|get|exists|has|SELECT|sismember|includes)\b/i.test(routeText) && used;
      findings.push(
        makeFinding(
          'MISSING_IDEMPOTENCY',
          'YELLOW',
          line(p, eventId.index),
          lookup
            ? 'The event ID is looked up and stored in separate steps. Two retries arriving together can both pass the lookup.'
            : 'The event ID is read, but nothing visible uses it to block a second run.',
          lookup ? { title: 'Duplicate check has a race condition' } : {},
        ),
      );
    } else if (!CLAIM_CHECKED.test(routeText.slice(routeText.search(ATOMIC_CLAIM)))) {
      findings.push(makeFinding('MISSING_IDEMPOTENCY', 'YELLOW', line(p, claims[0].index), 'The event ID is stored, but the code does not check whether it was new before continuing.'));
    } else if (fulfil && fulfil.index < claimIndex(p, route, claims[0]) && sameSpan(route, fulfil.index, claims[0].index)) {
      findings.push(makeFinding('MISSING_IDEMPOTENCY', 'YELLOW', line(p, fulfil.index), 'The order is fulfilled before the event ID is claimed, so a retry can fulfil it again.'));
    } else evidence.push('Retries are deduplicated on x-razorpay-event-id');
  }

  if (fulfil) {
    const authorized = findIn(p, route, /['"]payment\.authorized['"]/)[0];
    const captured = findIn(p, route, /['"](payment\.captured|order\.paid)['"]/)[0];
    if (authorized)
      findings.push(makeFinding('UNCAPTURED_EVENT', 'YELLOW', line(p, authorized.index), 'This handler also acts on payment.authorized, which means the money has not been captured yet.'));
    else if (!captured)
      findings.push(makeFinding('UNCAPTURED_EVENT', 'YELLOW', line(p, fulfil.index), 'The handler fulfils without checking the event type, so payment.failed would be treated as paid.'));
    else evidence.push('Fulfilment waits for a captured payment');
  } else if (!opaque.length) {
    findings.push(
      makeFinding('INSUFFICIENT_CONTEXT', 'YELLOW', line(p, route.at), `${route.path} does not show how the order is marked paid.`, { title: 'No fulfilment path visible' }),
    );
  }
}

/** With a duplicate-key exception, the claim is the insert, not the `except` line. */
function claimIndex(p: Program, route: Route, claim: RegExpExecArray): number {
  if (!/Error|Violation|P2002|11000|23505|DUP/.test(claim[0])) return claim.index;
  return findIn(p, route, /\.\s*(add|create|insert\w*)\s*\(/, 'bare')[0]?.index ?? claim.index;
}

/** `if (!eventId) return` proves the header exists, not that it is deduplicated. */
function isGuardOnly(p: Program, index: number): boolean {
  const start = p.bare.lastIndexOf('\n', index) + 1;
  return /^\s*if\s*\(?\s*(!|not\b)\s*[\w$]*$/.test(p.bare.slice(start, index));
}

const sameSpan = (route: Route, a: number, b: number) => route.reach.some(([x, y]) => a >= x && a < y && b >= x && b < y);

function reviewComparison(p: Program, route: Route, findings: Finding[], evidence: string[]) {
  const checks = signatureChecks(p, route);
  if (!checks.length) return;
  const text = route.reach.map(([a, b]) => p.bare.slice(a, b)).join('\n');
  let safe = checks.some((c) => isEnforced(p, route, c));
  if (checks.some((c) => c.kind === 'hmac')) {
    for (const c of comparisons(p, route)) {
      if (c.kind === 'plain') {
        safe = false;
        findings.push(makeFinding('NON_CONSTANT_TIME_COMPARE', 'YELLOW', line(p, c.span[0]), `\`${p.source.slice(...c.span)}\` stops at the first different character.`, { range: c.span }));
      }
      if (c.kind === 'timingSafeEqual' && !/\.(length|byteLength)\s*(===?|!==?)|(===?|!==?)\s*[\w$.]+\.(length|byteLength)/.test(text)) {
        safe = false;
        findings.push(
          makeFinding('NON_CONSTANT_TIME_COMPARE', 'YELLOW', line(p, c.span[0]), 'crypto.timingSafeEqual throws when the two buffers have different lengths, and no length check is visible.', {
            title: 'timingSafeEqual without a length check',
            blastRadius: 'A signature of the wrong length crashes the request instead of being rejected cleanly.',
          }),
        );
      }
    }
  }
  const sdk = checks.find((c) => c.sdkName && p.language === 'node');
  if (sdk)
    findings.push(
      makeFinding('NON_CONSTANT_TIME_COMPARE', 'NOTE', line(p, sdk.call.at), `${sdk.sdkName} compares with === in razorpay-node 2.9.8 and earlier. Version 2.9.9 is timing-safe.`, {
        title: 'Use razorpay-node 2.9.9 or later',
        fixHint: 'Pin "razorpay": "^2.9.9" in package.json.',
      }),
    );
  if (safe) evidence.push(sdk ? 'Bad signatures are rejected' : 'Bad signatures are rejected with a timing-safe comparison');
}

function reviewSecret(p: Program, route: Route, findings: Finding[], evidence: string[]) {
  for (const check of signatureChecks(p, route)) {
    if (check.sdkName && /^verify_payment/.test(check.sdkName)) {
      evidence.push('Each signature uses its own secret');
      continue;
    }
    const origin = secretOrigin(p, check.secret, route);
    // Literals and hidden values are already reported by HARDCODED_KEY.
    if (origin.kind !== 'env' || !origin.name) continue;
    const isWebhookSecret = /WEBHOOK|WHSEC|HOOK_SECRET/i.test(origin.name);
    const isKeySecret = !isWebhookSecret && /KEY_?SECRET|API_?SECRET|RAZORPAY_SECRET|RZP_SECRET/i.test(origin.name);
    const index = check.secret![0];
    const where = origin.span ?? check.secret!;
    if (route.role === 'webhook' && isKeySecret)
      findings.push(makeFinding('WRONG_SECRET_SCOPE', 'YELLOW', line(p, where[0]), `${origin.name} is the API Key Secret. Razorpay signs webhooks with the separate Webhook Secret set in the Dashboard.`, { range: where }));
    else if (route.role === 'callback' && isWebhookSecret)
      findings.push(makeFinding('WRONG_SECRET_SCOPE', 'YELLOW', line(p, where[0]), `${origin.name} is the Webhook Secret. Razorpay signs Checkout payments with the API Key Secret.`, { range: where }));
    else if (!isWebhookSecret && !isKeySecret)
      findings.push(makeFinding('WRONG_SECRET_SCOPE', 'YELLOW', line(p, index), `The name ${origin.name} does not say whether this is the Key Secret or the Webhook Secret.`, { title: 'Cannot tell which secret this is' }));
    else evidence.push('Each signature uses its own secret');
  }
}

function reviewContext(p: Program, route: Route, findings: Finding[]) {
  const calls = opaqueCalls(p, route);
  const guards = [...route.opaqueGuards, ...p.opaqueGlobals];
  if (calls.length)
    findings.push(
      makeFinding('INSUFFICIENT_CONTEXT', 'YELLOW', line(p, calls[0].at), `${list(calls.map((c) => `${c.name}()`))} ${calls.length > 1 ? 'are' : 'is'} not defined in this snippet, so what happens to the payment is unknown.`, {
        title:
          route.role === 'webhook' && !signatureChecks(p, route).length && !findIn(p, route, EVENT_ID).length
            ? 'Cannot verify idempotency or signature middleware from partial context. Manual sign-off required.'
            : `Refused to approve: ${calls[0].name}() is not shown`,
      }),
    );
  if (guards.length)
    findings.push(
      makeFinding('INSUFFICIENT_CONTEXT', 'YELLOW', line(p, route.at), `${route.path} depends on ${list(guards)}, which ${guards.length > 1 ? 'are' : 'is'} not shown.`, {
        title: 'Refused to approve: middleware is not shown',
      }),
    );
}
