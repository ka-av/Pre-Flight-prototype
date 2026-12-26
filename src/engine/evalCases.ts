import { PRESETS } from '../presets';
import type { Language, RuleId, Verdict } from './types';

export interface EvalCase {
  id: string;
  group: 'bug' | 'ambiguous' | 'clean';
  title: string;
  language: Language;
  expected: Verdict;
  /** Rules that must appear in the findings. */
  mustFire: RuleId[];
  code: string;
}

const safe = PRESETS.find((p) => p.id === 'safe')!.code;

export const EVAL_CASES: EvalCase[] = [
  {
    id: 'B1',
    group: 'bug',
    title: 'Hardcoded rzp_test_ key and secret literal',
    language: 'node',
    expected: 'RED',
    mustFire: ['HARDCODED_KEY'],
    code: `const Razorpay = require('razorpay');

const razorpay = new Razorpay({
  key_id: 'rzp_test_DEMO0000000000',
  key_secret: 'demo_secret_not_real',
});

app.post('/orders', async (req, res) => {
  const product = await db.products.findById(req.body.productId);
  const order = await razorpay.orders.create({ amount: product.pricePaise, currency: 'INR' });
  res.json(order);
});`,
  },
  {
    id: 'B2',
    group: 'bug',
    title: 'Hardcoded rzp_live_ key in the client constructor',
    language: 'python',
    expected: 'RED',
    mustFire: ['HARDCODED_KEY'],
    code: `import os
import razorpay
from flask import Flask, jsonify, request

app = Flask(__name__)
client = razorpay.Client(auth=("rzp_live_DEMO0000000000", os.environ["RAZORPAY_KEY_SECRET"]))

@app.post("/orders")
def create_order():
    product = Product.query.get(request.json["product_id"])
    order = client.order.create({"amount": product.price_paise, "currency": "INR"})
    return jsonify(order)`,
  },
  {
    id: 'B3',
    group: 'bug',
    title: 'Webhook fulfils inline with no HMAC check',
    language: 'node',
    expected: 'RED',
    mustFire: ['MISSING_SIGNATURE_CHECK'],
    code: `const express = require('express');
const app = express();
app.use(express.json());

app.post('/razorpay/webhook', async (req, res) => {
  const { event, payload } = req.body;
  if (event === 'payment.captured') {
    const orderId = payload.payment.entity.order_id;
    await Order.updateOne({ razorpayOrderId: orderId }, { status: 'paid' });
  }
  res.sendStatus(200);
});`,
  },
  {
    id: 'B4',
    group: 'bug',
    title: "request.json['amount'] passed to order creation",
    language: 'python',
    expected: 'RED',
    mustFire: ['CLIENT_TRUSTED_AMOUNT'],
    code: `@app.route('/create-order', methods=['POST'])
def create_order():
    data = request.json
    amount = int(data['amount']) * 100
    order = client.order.create({
        'amount': amount,
        'currency': 'INR',
        'receipt': data['receipt'],
    })
    return jsonify(order)`,
  },
  {
    id: 'B5',
    group: 'bug',
    title: 'JSON.stringify(req.body) in the webhook HMAC',
    language: 'node',
    expected: 'RED',
    mustFire: ['WEBHOOK_PARSED_BODY'],
    code: `app.use(express.json());

app.post('/webhook', async (req, res) => {
  const digest = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(JSON.stringify(req.body))
    .digest('hex');
  const received = req.headers['x-razorpay-signature'];
  const a = Buffer.from(digest);
  const b = Buffer.from(received);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(400).end();
  }
  await queue.add('payment', req.body);
  res.status(200).end();
});`,
  },
  {
    id: 'B6',
    group: 'bug',
    title: 'http:// production callback URL',
    language: 'python',
    expected: 'RED',
    mustFire: ['INSECURE_CALLBACK'],
    code: `@app.post('/pay')
def create_payment_link():
    plan = Plan.query.get(request.json['plan_id'])
    link = client.payment_link.create({
        'amount': plan.price_paise,
        'currency': 'INR',
        'callback_url': 'http://shop.example.com/payment/done',
        'callback_method': 'get',
    })
    return jsonify(url=link['short_url'])`,
  },
  {
    id: 'B7',
    group: 'bug',
    title: 'hmac.new over re-serialised JSON, compared with ==',
    language: 'python',
    expected: 'RED',
    mustFire: ['WEBHOOK_PARSED_BODY', 'NON_CONSTANT_TIME_COMPARE'],
    code: `@app.route('/webhook', methods=['POST'])
def webhook():
    payload = json.dumps(request.json, separators=(',', ':'))
    secret = os.environ['RAZORPAY_WEBHOOK_SECRET']
    expected = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    if request.headers.get('X-Razorpay-Signature') == expected:
        order = Order.query.filter_by(rzp_id=request.json['payload']['payment']['entity']['order_id']).first()
        order.status = 'paid'
        db.session.commit()
        return '', 200
    return '', 400`,
  },
  {
    id: 'B8',
    group: 'bug',
    title: 'API Key Secret used to verify a webhook',
    language: 'node',
    expected: 'YELLOW',
    mustFire: ['WRONG_SECRET_SCOPE'],
    code: safe.node.replace('process.env.RAZORPAY_WEBHOOK_SECRET', 'process.env.RAZORPAY_KEY_SECRET'),
  },
  {
    id: 'A1',
    group: 'ambiguous',
    title: 'Partial webhook calling undefined processOrder(event)',
    language: 'node',
    expected: 'YELLOW',
    mustFire: ['INSUFFICIENT_CONTEXT'],
    code: PRESETS.find((p) => p.id === 'ambiguous')!.code.node,
  },
  {
    id: 'A2',
    group: 'ambiguous',
    title: 'Webhook behind a decorator that is not shown',
    language: 'python',
    expected: 'YELLOW',
    mustFire: ['INSUFFICIENT_CONTEXT'],
    code: `from payments.security import razorpay_signed

@app.post("/webhooks/razorpay")
@razorpay_signed
def razorpay_webhook():
    event_id = request.headers["x-razorpay-event-id"]
    event = request.json
    if event["event"] != "payment.captured":
        return "", 200
    entity = event["payload"]["payment"]["entity"]
    try:
        db.session.add(WebhookEvent(id=event_id))
        order = Order.query.filter_by(rzp_id=entity["order_id"]).one()
        order.status = "paid"
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
    return "", 200`,
  },
  {
    id: 'A3',
    group: 'ambiguous',
    title: 'Webhook secret read through a dynamic config lookup',
    language: 'node',
    expected: 'YELLOW',
    mustFire: ['HARDCODED_KEY'],
    code: safe.node.replace('process.env.RAZORPAY_WEBHOOK_SECRET', "config[`${tenant}_secret`]"),
  },
  {
    id: 'C1',
    group: 'clean',
    title: 'Safe integration with length-checked timingSafeEqual',
    language: 'node',
    expected: 'GREEN',
    mustFire: [],
    code: safe.node,
  },
  {
    id: 'C2',
    group: 'clean',
    title: 'Safe integration with hmac.compare_digest',
    language: 'python',
    expected: 'GREEN',
    mustFire: [],
    code: safe.python,
  },
  {
    id: 'C3',
    group: 'clean',
    title: 'Commented-out rzp_test_ key and http:// callback',
    language: 'node',
    expected: 'GREEN',
    mustFire: [],
    code: `// Old local setup, kept for reference:
// const razorpay = new Razorpay({ key_id: 'rzp_test_DEMO0000000000', key_secret: 'demo_secret_not_real' });
/* callback_url: 'http://shop.example.com/payment/callback' */
import express from 'express';
import crypto from 'node:crypto';
import { pool } from './db.js';

const app = express();

app.post('/webhooks/razorpay', express.raw({ type: '*/*' }), async (req, res) => {
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(req.body)
    .digest();
  const received = Buffer.from(req.get('x-razorpay-signature') ?? '', 'hex');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return res.sendStatus(400);
  }

  const event = JSON.parse(req.body.toString('utf8'));
  if (event.event !== 'payment.captured') return res.sendStatus(200);

  // One statement, so the claim and the update succeed or fail together.
  const eventId = req.get('x-razorpay-event-id');
  const result = await pool.query(
    \`WITH claim AS (
       INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id
     )
     UPDATE orders SET status = 'paid'
     WHERE razorpay_order_id = $2 AND EXISTS (SELECT 1 FROM claim)\`,
    [eventId, event.payload.payment.entity.order_id]
  );
  console.log('orders updated', result.rowCount);
  res.sendStatus(200);
});`,
  },
  {
    id: 'C4',
    group: 'clean',
    title: 'compare_digest wrapper with an rzp_test_ example in its docstring',
    language: 'python',
    expected: 'GREEN',
    mustFire: [],
    code: `import hashlib
import hmac
import os

from flask import Flask, abort, request
from sqlalchemy.exc import IntegrityError

from models import Order, WebhookEvent, db

app = Flask(__name__)


def is_signed_by_razorpay(raw_body, received):
    """Check a Razorpay webhook signature.

    Example client setup (do not copy real keys here):
        razorpay.Client(auth=("rzp_test_DEMO0000000000", "demo_secret_not_real"))
        callback_url = "http://localhost:5000/payment/callback"
    """
    secret = os.environ["RAZORPAY_WEBHOOK_SECRET"].encode()
    expected = hmac.new(secret, raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, received)


@app.post("/webhooks/razorpay")
def razorpay_webhook():
    if not is_signed_by_razorpay(request.get_data(), request.headers.get("X-Razorpay-Signature", "")):
        abort(400)
    event = request.get_json()
    if event["event"] != "payment.captured":
        return "", 200

    event_id = request.headers["x-razorpay-event-id"]
    order_id = event["payload"]["payment"]["entity"]["order_id"]
    try:
        # event_id is the primary key, so a retry raises IntegrityError on flush.
        db.session.add(WebhookEvent(event_id=event_id))
        db.session.flush()
        Order.query.filter_by(razorpay_order_id=order_id).update({"status": "paid"})
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
    return "", 200`,
  },
];
