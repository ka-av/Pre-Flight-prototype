import { findRecoverable, messageProblem, rupees } from '../src/recovery/recovery.js';
import { SAMPLE_ORDERS } from '../src/recovery/sampleOrders.js';
import { askGemini, fail, refuse } from './_gemini.js';

/** Writes one recovery message. Callers choose a sample order; they cannot send their own text. */
const SYSTEM = `You write short customer messages for an Indian online shop that is fixing its own payment mistake.

Be warm, direct and apologetic. The mistake was the shop's, so never blame, accuse or pressure the customer, and give them a free way to return the item. Use only the facts provided. Copy the order ID and every amount exactly as written, and mention no other amounts, dates, discounts or deadlines. Write [payment link] exactly once where the link goes, and no other links or contact details. Use plain text in 3 short paragraphs with a blank line between them, and under 90 words. Start with "Hi" and the customer's name. Do not sign off with a name.`;

const SCHEMA = { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] };

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { orderId?: unknown; kind?: unknown } | null;
  const found = findRecoverable(SAMPLE_ORDERS, ['UNDERPAID', 'FULFILLED_TWICE']).cases.find((c) => c.message && c.order.id === body?.orderId && c.kind === body?.kind);
  if (!found) return fail(400, 'Unknown sample order');
  const refused = refuse(request);
  if (refused) return refused;

  const { order, kind, atRiskPaise } = found;
  const facts = [`Customer: ${order.customer}`, `Order: ${order.id}`, `Item: ${order.item}`];
  if (kind === 'UNDERPAID')
    facts.push(`Charged by mistake: ${rupees(order.capturedPaise)}`, `Correct price: ${rupees(order.capturedPaise + atRiskPaise)}`, `Still to pay: ${rupees(atRiskPaise)}`, 'Choices: pay the rest with the link, or return the item free for a full refund.');
  else facts.push('The order was shipped more than once but charged once.', `Price of the extra item: ${rupees(atRiskPaise)}`, 'Choices: free pickup of the extra parcel, or keep it and pay with the link.');

  const reply = await askGemini(SYSTEM, `Write the message.\n\n${facts.join('\n')}`, SCHEMA);
  if (reply instanceof Response) return reply;
  const message = (reply.data as { message?: unknown } | null)?.message;
  if (typeof message !== 'string' || messageProblem(message, found)) return fail(502, 'The AI draft failed the fact check');
  return Response.json({ model: reply.model, message: message.trim() });
}
