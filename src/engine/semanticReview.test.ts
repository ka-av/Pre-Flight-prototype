import { describe, expect, it } from 'vitest';
import { PRESETS } from '../presets';
import type { Language, RuleId } from './types';
import { scan } from './verdict';

const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
const LANGS: Language[] = ['node', 'python'];

/** Edits the safe preset, and fails loudly if the text to replace is gone. */
function mutate(language: Language, ...edits: Array<[string, string]>) {
  let code = preset('safe').code[language];
  for (const [from, to] of edits) {
    expect(code).toContain(from);
    code = code.replaceAll(from, to);
  }
  const result = scan(code, language);
  return { verdict: result.verdict, rules: [...result.layer1, ...result.layer2].filter((f) => f.severity !== 'NOTE').map((f) => f.rule as RuleId) };
}

describe.each(LANGS)('presets (%s)', (language) => {
  it.each([
    ['free-item', 'RED'],
    ['skipped-hmac', 'RED'],
    ['ambiguous', 'YELLOW'],
    ['safe', 'GREEN'],
  ])('%s is %s', (id, verdict) => expect(scan(preset(id).code[language], language).verdict).toBe(verdict));

  it.each(['free-item', 'skipped-hmac', 'ambiguous'])('the patch for %s turns it GREEN', (id) => expect(scan(preset(id).patched![language], language).verdict).toBe('GREEN'));

  it('the default demo shows all three planted bugs', () => {
    const r = scan(preset('free-item').code[language], language);
    expect(r.layer1.map((f) => f.rule)).toEqual(['CLIENT_TRUSTED_AMOUNT']);
    expect(r.layer2.map((f) => f.rule).sort()).toEqual(['FULFILL_ON_REDIRECT', 'MISSING_IDEMPOTENCY']);
  });
  it('the second demo shows every planted bug', () => {
    const rules = new Set(scan(preset('skipped-hmac').code[language], language).layer1.map((f) => f.rule));
    expect(rules).toEqual(new Set(['HARDCODED_KEY', 'MISSING_SIGNATURE_CHECK', 'WEBHOOK_PARSED_BODY', 'INSECURE_CALLBACK']));
  });
});

describe('one bug added to the safe preset is never GREEN', () => {
  it.each<[string, Language, RuleId, Array<[string, string]>]>([
    ['swapped webhook secret', 'python', 'WRONG_SECRET_SCOPE', [['RAZORPAY_WEBHOOK_SECRET', 'RAZORPAY_KEY_SECRET']]],
    ['webhook secret on checkout', 'node', 'WRONG_SECRET_SCOPE', [['razorpay_signature, process.env.RAZORPAY_KEY_SECRET', 'razorpay_signature, process.env.RAZORPAY_WEBHOOK_SECRET']]],
    ['unclear secret name', 'node', 'WRONG_SECRET_SCOPE', [['process.env.RAZORPAY_WEBHOOK_SECRET', 'process.env.PAYMENTS_TOKEN']]],
    ['plain comparison', 'node', 'NON_CONSTANT_TIME_COMPARE', [['expected.length === received.length && crypto.timingSafeEqual(expected, received)', "expected.toString() === received.toString()"]]],
    ['plain comparison', 'python', 'NON_CONSTANT_TIME_COMPARE', [['hmac.compare_digest(expected.encode(), signature.encode())', 'expected == signature']]],
    ['no length check', 'node', 'NON_CONSTANT_TIME_COMPARE', [['expected.length === received.length && ', '']]],
    ['claim removed', 'node', 'MISSING_IDEMPOTENCY', [[' ON CONFLICT DO NOTHING', '']]],
    ['claim result ignored', 'python', 'MISSING_IDEMPOTENCY', [['if claim.rowcount == 1:', 'if True:'], ['if paid.rowcount == 1:', 'if True:']]],
    ['header read but unused', 'node', 'MISSING_IDEMPOTENCY', [["'INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING',\n      [eventId]", "'SELECT 1'"]]],
    ['authorised payments', 'node', 'UNCAPTURED_EVENT', [["event.event !== 'payment.captured'", "event.event !== 'payment.authorized'"]]],
    ['no event type check', 'python', 'UNCAPTURED_EVENT', [['if event["event"] != "payment.captured":', 'if not event:']]],
    ['client order ID', 'node', 'CLIENT_ORDER_ID', [['${order.razorpay_order_id}|', '${req.body.razorpay_order_id}|']]],
    ['client order ID', 'python', 'CLIENT_ORDER_ID', [["order['razorpay_order_id']}|", "request.json['razorpay_order_id']}|"]]],
    ['fulfil on redirect', 'node', 'FULFILL_ON_REDIRECT', [["res.json({ status: 'processing' });", "await db.query(\"UPDATE orders SET status = 'paid' WHERE id = $1\", [orderId]); res.json({});"]]],
    ['hidden helper', 'node', 'INSUFFICIENT_CONTEXT', [['await shipOrder(client, razorpayOrderId)', 'await fulfilment.runAll(razorpayOrderId)']]],
    ['hidden middleware', 'node', 'INSUFFICIENT_CONTEXT', [["app.post('/webhooks/razorpay', ", "app.post('/webhooks/razorpay', tenantGuard, "]]],
    ['signature check deleted', 'python', 'MISSING_SIGNATURE_CHECK', [['if not signature_matches(body, signature, os.environ["RAZORPAY_WEBHOOK_SECRET"]):\n        abort(400)', 'pass']]],
  ])('%s (%s)', (_name, language, rule, edits) => {
    const r = mutate(language, ...edits);
    expect(r.verdict).not.toBe('GREEN');
    expect(r.rules).toContain(rule);
  });
});

describe('fail-closed defaults', () => {
  it.each([
    ['empty editor', ''],
    ['unrelated code', 'const add = (a, b) => a + b;'],
    ['order creation with no webhook', "app.post('/o', async (req, res) => { const p = await db.products.findById(1); res.json(await razorpay.orders.create({ amount: p.price, currency: 'INR' })); });"],
    ['unfinished code', "app.post('/webhook', async (req, res) => { if (("],
  ])('%s is YELLOW', (_n, code) => expect(scan(code, 'node').verdict).toBe('YELLOW'));

  it('flags a separate lookup and insert as a race', () => {
    const r = scan(
      `app.post('/webhook', express.raw(), async (req, res) => {
  if (!validateWebhookSignature(req.body, req.headers['x-razorpay-signature'], process.env.RAZORPAY_WEBHOOK_SECRET)) return res.end();
  const eventId = req.headers['x-razorpay-event-id'];
  if (await db.events.findOne({ eventId })) return res.end();
  await db.events.insertOne({ eventId });
  if (JSON.parse(req.body).event === 'payment.captured') await db.orders.updateOne({}, { status: 'paid' });
});`,
      'node',
    );
    expect(r.verdict).toBe('YELLOW');
    expect(r.layer2.find((f) => f.rule === 'MISSING_IDEMPOTENCY')?.title).toMatch(/race/);
  });

  it('spots a browser order ID in a concatenated SDK check', () => {
    const r = scan(
      `app.post('/verify', (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const body = razorpay_order_id + '|' + razorpay_payment_id;
  if (!validateWebhookSignature(body, razorpay_signature, process.env.RAZORPAY_KEY_SECRET)) return res.end();
});`,
      'node',
    );
    expect(r.layer2.find((f) => f.rule === 'CLIENT_ORDER_ID')?.title).toMatch(/comes from the browser/);
  });

  it('SDK version advice is a note and does not change the verdict', () => {
    const code = preset('safe').code.node.replace(
      "!signatureMatches(req.body, signature, process.env.RAZORPAY_WEBHOOK_SECRET)",
      "!Razorpay.validateWebhookSignature(req.body.toString(), signature, process.env.RAZORPAY_WEBHOOK_SECRET)",
    );
    const r = scan(code, 'node');
    expect(r.layer2.map((f) => f.severity)).toEqual(['NOTE']);
    expect(r.verdict).toBe('GREEN');
  });
});
