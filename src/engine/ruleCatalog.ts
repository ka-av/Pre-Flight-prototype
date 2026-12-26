import type { Finding, RuleId, Severity } from './types';

interface RuleCopy {
  layer: 1 | 2;
  title: string;
  /** Why this layer owns the check. */
  owner: string;
  blastRadius: string;
  fixHint: string;
}

export const RULES: Record<RuleId, RuleCopy> = {
  HARDCODED_KEY: {
    layer: 1,
    title: 'Hardcoded Razorpay credential',
    owner: 'A key literal is either in the file or it is not. No judgement needed.',
    blastRadius:
      'Anyone who can read this repository can use the secret to forge payment signatures and call the Razorpay API as the merchant.',
    fixHint: 'Read the key from an environment variable and rotate the exposed one in the Razorpay Dashboard.',
  },
  MISSING_SIGNATURE_CHECK: {
    layer: 1,
    title: 'Razorpay signature is never verified',
    owner: 'An HMAC call and a branch that rejects bad signatures can be found by static checks.',
    blastRadius: 'Anyone who finds this URL can post a fake "payment successful" message and receive goods without paying.',
    fixHint: 'Compute HMAC-SHA256 with the right secret, compare it in constant time, and return 400 when it does not match.',
  },
  CLIENT_TRUSTED_AMOUNT: {
    layer: 1,
    title: 'Order amount comes from the browser',
    owner: 'The path from request data to the order amount can be traced in the code.',
    blastRadius: 'An attacker can tamper with the checkout request to pay ₹1 for a ₹4,999 item.',
    fixHint: 'Look up the price on the server by product ID. Razorpay expects paise, so ₹4,999 is 499900.',
  },
  WEBHOOK_PARSED_BODY: {
    layer: 1,
    title: 'Webhook HMAC uses a parsed body',
    owner: 'What is passed into the HMAC call can be read directly from the code.',
    blastRadius:
      'Re-serialised JSON can differ from the bytes Razorpay signed. Genuine webhooks then fail verification, and customers who paid never get their order.',
    fixHint: 'Pass the raw request body to the HMAC: express.raw() in Express, request.get_data() in Flask.',
  },
  INSECURE_CALLBACK: {
    layer: 1,
    title: 'Callback URL uses http://',
    owner: 'The URL scheme is a fact in the source.',
    blastRadius: 'Payment IDs and signatures travel unencrypted, so anyone on the same network can read or change them.',
    fixHint: 'Use an https:// URL for every callback and webhook.',
  },
  FULFILL_ON_REDIRECT: {
    layer: 2,
    title: 'Order is fulfilled on the browser redirect',
    owner: 'Deciding whether a route is allowed to ship goods means reading the payment flow.',
    blastRadius:
      'A customer who closes the tab after paying never gets their order, and an order can ship before the payment is captured.',
    fixHint: 'Show a "processing" state here and mark the order paid only in the verified payment.captured webhook.',
  },
  MISSING_IDEMPOTENCY: {
    layer: 2,
    title: 'Webhook retries can fulfil twice',
    owner: 'Proving that a handler is safe to run twice depends on how it stores state.',
    blastRadius: 'Razorpay retries webhooks for 24 hours when a response is slow or fails. Each retry can ship the same order again.',
    fixHint: 'Insert x-razorpay-event-id into a table with a unique constraint and continue only if the row was new.',
  },
  WRONG_SECRET_SCOPE: {
    layer: 2,
    title: 'Wrong secret for this signature',
    owner: 'Matching a secret to its purpose means knowing what the route is for.',
    blastRadius: 'Every genuine signature fails the check. Payments succeed at Razorpay while the merchant never records them.',
    fixHint: 'Use the Webhook Secret for webhooks and the API Key Secret for Checkout signatures.',
  },
  NON_CONSTANT_TIME_COMPARE: {
    layer: 2,
    title: 'Signature comparison is not timing-safe',
    owner: 'Whether two values are signatures depends on what they mean, not only on the operator.',
    blastRadius: 'Response times can leak how much of a guessed signature is right, which helps an attacker forge one.',
    fixHint: 'Check the lengths match, then use crypto.timingSafeEqual (Node) or hmac.compare_digest (Python).',
  },
  CLIENT_ORDER_ID: {
    layer: 2,
    title: 'Order ID in the signature comes from the browser',
    owner: 'Knowing which order ID is trustworthy means understanding the checkout flow.',
    blastRadius: 'A valid signature from a cheap order can be replayed against an expensive one.',
    fixHint: 'Load the Razorpay order ID you stored when the order was created and verify against that.',
  },
  UNCAPTURED_EVENT: {
    layer: 2,
    title: 'Fulfilment is not limited to captured payments',
    owner: 'Which event is safe to act on is a payment rule, not a syntax rule.',
    blastRadius: 'Goods can ship for a payment that failed or was only authorised. An authorised payment can still be refunded automatically.',
    fixHint: 'Fulfil only when the event is payment.captured or order.paid.',
  },
  INSUFFICIENT_CONTEXT: {
    layer: 2,
    title: 'Not enough context to approve',
    owner: 'When the code does not prove safety, the reviewer must refuse to guess.',
    blastRadius: 'If the hidden code skips a check, forged or repeated webhooks could release goods and nobody would be warned.',
    fixHint: 'Paste the missing code, or confirm it yourself and sign off with a reason.',
  },
  LLM_FINDING: {
    layer: 2,
    title: 'Flagged by the live LLM',
    owner: 'Open-ended logic review is what the model is for.',
    blastRadius: 'See the explanation above.',
    fixHint: 'Review the code path the model describes.',
  },
  LLM_UNAVAILABLE: {
    layer: 2,
    title: 'Live LLM review did not complete',
    owner: 'A review that did not run cannot approve anything.',
    blastRadius: 'Without the review, a logic bug could go unnoticed. The local analyzer still ran.',
    fixHint: 'Check your key and try again, or switch to simulated mode.',
  },
};

export function makeFinding(
  rule: RuleId,
  severity: Severity,
  line: number,
  why: string,
  extra: Partial<Pick<Finding, 'title' | 'blastRadius' | 'fixHint' | 'range' | 'source'>> = {},
): Finding {
  const { layer, title, blastRadius, fixHint } = RULES[rule];
  return { id: `${rule}:${line}:${severity}:${extra.range?.[0] ?? extra.title ?? ''}`, rule, layer, severity, line, why, title, blastRadius, fixHint, source: 'local', ...extra };
}

export function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const order = { RED: 0, YELLOW: 1, NOTE: 2 };
  return findings
    .filter((f) => !seen.has(f.id) && seen.add(f.id))
    .sort((a, b) => order[a.severity] - order[b.severity] || a.line - b.line);
}
