import { describe, expect, it } from 'vitest';
import { runDeterministicRules } from './deterministicRules';
import type { Language, RuleId, Severity } from './types';

const run = (code: string, language: Language = 'node') => runDeterministicRules(code, language).map((f) => [f.rule, f.severity, f.line] as [RuleId, Severity, number]);
const only = (code: string, rule: RuleId, language: Language = 'node') => run(code, language).filter(([r]) => r === rule).map(([, s, l]) => `${s}:${l}`);

describe('HARDCODED_KEY', () => {
  it('reports the exact line', () => expect(only(`const a = 1;\n\nconst k = "rzp_live_abc123";`, 'HARDCODED_KEY')).toEqual(['RED:3']));
  it('ignores comments and docstrings', () => {
    expect(only(`// rzp_test_abc123\n/* rzp_live_abc123 */`, 'HARDCODED_KEY')).toEqual([]);
    expect(only(`# rzp_test_abc123\ndef f():\n    """Use rzp_test_abc123."""\n    return 1`, 'HARDCODED_KEY', 'python')).toEqual([]);
  });
  it('is not fooled by comment markers inside strings', () => expect(only(`const u = "https://x.com"; const k = "rzp_test_abc123";`, 'HARDCODED_KEY')).toEqual(['RED:1']));
  it('still scans an assigned triple-quoted string', () => expect(only(`KEY = """rzp_live_abc123"""`, 'HARDCODED_KEY', 'python')).toEqual(['RED:1']));
  it('catches a literal fallback behind an env variable', () => {
    expect(only(`new Razorpay({ key_id: process.env.ID, key_secret: process.env.RAZORPAY_KEY_SECRET || 'abcdef123456' })`, 'HARDCODED_KEY')).toEqual(['RED:1']);
    expect(only(`c = razorpay.Client(auth=(os.environ["ID"], os.getenv("RAZORPAY_KEY_SECRET", "abcdef123456")))`, 'HARDCODED_KEY', 'python')).toEqual(['RED:1']);
  });
  it('follows a secret through a variable', () => {
    expect(only(`const s = 'abcdef123456';\nnew Razorpay({ key_id: process.env.ID, key_secret: s })`, 'HARDCODED_KEY')).toEqual(['RED:1']);
    expect(only(`const s = process.env.RAZORPAY_KEY_SECRET;\nnew Razorpay({ key_id: process.env.ID, key_secret: s })`, 'HARDCODED_KEY')).toEqual([]);
  });
  it('fails closed on indirection', () => {
    expect(only(`new Razorpay({ key_id: process.env.ID, key_secret: settings.get(name) })`, 'HARDCODED_KEY')).toEqual(['YELLOW:1']);
    expect(only(`const k = 'rzp_live_' + suffix;`, 'HARDCODED_KEY')).toEqual(['YELLOW:1']);
  });
  it('allows a prefix check', () => expect(only(`if (key.startsWith('rzp_test_')) warn();`, 'HARDCODED_KEY')).toEqual([]));
});

describe('MISSING_SIGNATURE_CHECK', () => {
  const hook = (body: string, app = 'const app = express();') => `${app}\napp.post('/webhook', async (req, res) => {\n${body}\n});`;

  it('blocks inline fulfilment without a check', () => expect(only(hook(`await Order.update({ status: 'paid' });`), 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:2']));
  it('blocks a check that only appears in a comment', () =>
    expect(only(hook(`// crypto.createHmac('sha256', s)\nawait Order.update({ status: 'paid' });`), 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:2']));
  it('blocks a result that is ignored or only logged', () => {
    expect(only(hook(`Razorpay.validateWebhookSignature(req.body, sig, s);\nawait Order.update({ status: 'paid' });`), 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:3']);
    expect(only(hook(`const ok = validateWebhookSignature(req.body, sig, s);\nif (!ok) { console.log('bad'); }\nawait Order.update({ status: 'paid' });`), 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:3']);
  });
  it('accepts an enforced SDK result', () => {
    expect(only(hook(`const ok = validateWebhookSignature(req.body, sig, s);\nif (!ok) return res.sendStatus(400);`), 'MISSING_SIGNATURE_CHECK')).toEqual([]);
    expect(only(hook(`if (validateWebhookSignature(req.body, sig, s)) { await Order.update({ status: 'paid' }); }`), 'MISSING_SIGNATURE_CHECK')).toEqual([]);
  });
  it('blocks a Python SDK error that is swallowed', () => {
    const code = (handler: string) => `@app.post("/webhook")\ndef hook():\n    try:\n        client.utility.verify_webhook_signature(body, sig, s)\n    except Exception:\n        ${handler}\n    order.status = "paid"\n    return "", 200`;
    expect(only(code('pass'), 'MISSING_SIGNATURE_CHECK', 'python')).toEqual(['RED:4']);
    expect(only(code('return "", 400'), 'MISSING_SIGNATURE_CHECK', 'python')).toEqual([]);
  });
  it('warns when hidden code could be checking', () => {
    expect(only(`app.post('/webhook', verifyRazorpay, async (req, res) => { await Order.update({ status: 'paid' }); });`, 'MISSING_SIGNATURE_CHECK')).toEqual(['YELLOW:1']);
    expect(only(hook(`await processOrder(req.body);`), 'MISSING_SIGNATURE_CHECK')).toEqual(['YELLOW:2']);
  });
  it('does not accept an unrelated helper as a possible check', () =>
    expect(only(hook(`await Order.update({ status: 'paid' });\nawait sendReceipt(req.body);`), 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:2']));
  it('checks named handlers', () =>
    expect(only(`const app = express();\nasync function onPaid(req, res) {\n  await Order.update({ status: 'paid' });\n}\napp.post('/webhook', onPaid);`, 'MISSING_SIGNATURE_CHECK')).toEqual(['RED:5']));
});

describe('CLIENT_TRUSTED_AMOUNT', () => {
  const order = (setup: string, amount: string) => `app.post('/o', async (req, res) => {\n${setup}\nawait razorpay.orders.create({ ${amount}, currency: 'INR' });\n});`;

  it.each([
    ['direct', '', 'amount: req.body.amount'],
    ['arithmetic', '', 'amount: Math.round(req.body.amount * 100)'],
    ['destructured shorthand', 'const { amount } = req.body;', 'amount'],
    ['renamed', 'const { amount: price } = req.body;', 'amount: price'],
    ['through variables', 'const b = req.body; const total = b.total;', 'amount: total * 100'],
    ['client value with a server fallback', 'const p = await db.products.findById(1);', 'amount: req.body.amount || p.price'],
    ['summed client prices', '', 'amount: req.body.items.reduce((s, i) => s + i.price, 0)'],
  ])('blocks %s', (_n, setup, amount) => expect(only(order(setup, amount), 'CLIENT_TRUSTED_AMOUNT')).toEqual(['RED:3']));

  it('blocks options objects and spreads', () => {
    expect(only(`app.post('/o', (req, res) => {\nconst options = { amount: req.body.amount, currency: 'INR' };\nrazorpay.orders.create(options);\n});`, 'CLIENT_TRUSTED_AMOUNT')).toEqual(['RED:2']);
    expect(only(order('', '...req.body'), 'CLIENT_TRUSTED_AMOUNT')).toEqual(['RED:3']);
  });
  it.each([
    ['database lookup', 'const p = await Product.findById(req.body.productId);', 'amount: p.price * 100'],
    ['catalog lookup', 'const PRICES = { a: 100 };', 'amount: PRICES[req.body.sku]'],
    ['nested catalog', "const PRICES = { a: { price: 100 } };", 'amount: PRICES[req.body.sku].price'],
    ['fixed price', '', 'amount: 49900'],
  ])('allows a %s', (_n, setup, amount) => expect(only(order(setup, amount), 'CLIENT_TRUSTED_AMOUNT')).toEqual([]));
  it('fails closed when the source is hidden', () => {
    expect(only(order('', 'amount: getAmount(req)'), 'CLIENT_TRUSTED_AMOUNT')).toEqual(['YELLOW:3']);
    expect(only(order('const p = await Product.findById(1);', 'amount: p.price * req.body.quantity'), 'CLIENT_TRUSTED_AMOUNT')).toEqual(['YELLOW:3']);
  });
  it('covers Python', () => {
    const py = (amount: string) => `@app.post("/o")\ndef o():\n    data = request.get_json()\n    client.order.create({"amount": ${amount}, "currency": "INR"})`;
    expect(only(py('data["amount"]'), 'CLIENT_TRUSTED_AMOUNT', 'python')).toEqual(['RED:4']);
    expect(only(py('int(float(data.get("amount")) * 100)'), 'CLIENT_TRUSTED_AMOUNT', 'python')).toEqual(['RED:4']);
    expect(only(py('Plan.query.get(data["plan"]).price'), 'CLIENT_TRUSTED_AMOUNT', 'python')).toEqual([]);
  });
});

describe('WEBHOOK_PARSED_BODY', () => {
  const hook = (pre: string, mw: string, body: string) => `${pre}\napp.post('/webhook', ${mw}async (req, res) => {\nif (!validateWebhookSignature(${body}, req.headers['x-razorpay-signature'], process.env.RAZORPAY_WEBHOOK_SECRET)) return res.end();\n});`;
  const raw = "express.raw({ type: 'application/json' }), ";

  it('blocks JSON.stringify, also through a variable', () => {
    expect(only(hook('', '', 'JSON.stringify(req.body)'), 'WEBHOOK_PARSED_BODY')).toEqual(['RED:3']);
    expect(only(`app.post('/webhook', (req, res) => {\nconst b = JSON.stringify(req.body);\nif (!validateWebhookSignature(b, s, process.env.RAZORPAY_WEBHOOK_SECRET)) return;\n});`, 'WEBHOOK_PARSED_BODY')).toEqual(['RED:2']);
  });
  it('blocks req.body behind express.json()', () => expect(only(hook('app.use(express.json());', '', 'req.body'), 'WEBHOOK_PARSED_BODY')).toEqual(['RED:3']));
  it('allows express.raw()', () => expect(only(hook('', raw, 'req.body.toString()'), 'WEBHOOK_PARSED_BODY')).toEqual([]));
  it('warns when express.json() runs before express.raw()', () => expect(only(hook('app.use(express.json());', raw, 'req.body'), 'WEBHOOK_PARSED_BODY')).toEqual(['YELLOW:3']));
  it('warns when the parser is not shown', () => expect(only(hook('', '', 'req.body'), 'WEBHOOK_PARSED_BODY')).toEqual(['YELLOW:3']));
  it('does not apply to checkout signatures', () =>
    expect(only(`app.post('/verify', (req, res) => {\nconst h = crypto.createHmac('sha256', s).update(order.id + '|' + req.body.razorpay_payment_id).digest('hex');\n});`, 'WEBHOOK_PARSED_BODY')).toEqual([]));
});

describe('INSECURE_CALLBACK', () => {
  it('blocks http and allows https', () => {
    expect(only(`const callback_url = 'http://shop.example.com/done';`, 'INSECURE_CALLBACK')).toEqual(['RED:1']);
    expect(only(`const callback_url = 'https://shop.example.com/done';`, 'INSECURE_CALLBACK')).toEqual([]);
  });
  it('warns on localhost', () => expect(only(`const callback_url = 'http://localhost:3000/done';`, 'INSECURE_CALLBACK')).toEqual(['YELLOW:1']));
  it('is not fooled by a localhost lookalike', () => expect(only(`const callback_url = 'http://localhost.evil.com/done';`, 'INSECURE_CALLBACK')).toEqual(['RED:1']));
});
