import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as message } from '../api/message';
import { POST as review } from '../api/review';
import { findRecoverable, messageProblem } from './recovery/recovery';
import { SAMPLE_ORDERS } from './recovery/sampleOrders';

let ip = 0;
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://demo.test/api', { method: 'POST', headers: { 'x-real-ip': String(ip), ...headers }, body: JSON.stringify(body) });
const gemini = (data: unknown, finishReason = 'STOP') => Response.json({ candidates: [{ finishReason, content: { parts: [{ text: 'thinking', thought: true }, { text: JSON.stringify(data) }] } }] });
const stub = (...replies: (() => Response)[]) => {
  const f = vi.fn(async (_url: string, _init: RequestInit) => replies[Math.min(f.mock.calls.length, replies.length) - 1]());
  vi.stubGlobal('fetch', f);
  return f;
};
const code = { code: 'const a = 1;', language: 'node' };
const good = { confident: true, findings: [] };
const cases = findRecoverable(SAMPLE_ORDERS, ['UNDERPAID', 'FULFILLED_TWICE']).cases;

beforeEach(() => {
  ip++;
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/review', () => {
  it('returns the review and names the model', async () => {
    const f = stub(() => gemini(good));
    const r = await review(post(code));
    expect(await r.json()).toEqual({ model: 'Gemini 3.5 Flash-Lite', review: good });
    expect(f.mock.calls[0][0]).toContain('gemini-3.5-flash-lite:generateContent');
    expect(f.mock.calls[0][0]).not.toContain('test-key');
  });
  it('tries once more when Gemini is busy or cut short', async () => {
    stub(() => new Response('', { status: 503 }), () => gemini(good));
    expect(await (await review(post(code))).json()).toMatchObject({ review: good });
    stub(() => gemini(good, 'MAX_TOKENS'), () => gemini(good));
    expect((await review(post(code))).status).toBe(200);
  });
  it('gives a plain reason at the free limit, without retrying', async () => {
    const f = stub(() => new Response('', { status: 429 }));
    const r = await review(post(code));
    expect([r.status, await r.json()]).toEqual([429, { error: 'Free Gemini limit reached' }]);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('refuses bad input, other sites and a missing key without calling Gemini', async () => {
    const f = stub(() => gemini(good));
    expect((await review(post({}))).status).toBe(400);
    expect((await review(post({ code: 'x'.repeat(20_001) }))).status).toBe(413);
    expect((await review(post(code, { origin: 'https://evil.test' }))).status).toBe(403);
    vi.stubEnv('GEMINI_API_KEY', '');
    expect((await review(post(code))).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it('limits each visitor', async () => {
    stub(() => gemini(good));
    for (let i = 0; i < 8; i++) expect((await review(post(code))).status).toBe(200);
    expect((await review(post(code))).status).toBe(429);
  });
});

describe('/api/message', () => {
  const item = cases.find((c) => c.order.id === 'SAMPLE-1001')!;
  const ask = { orderId: item.order.id, kind: item.kind };
  it('returns a draft that matches the order', async () => {
    stub(() => gemini({ message: item.message }));
    expect(await (await message(post(ask))).json()).toMatchObject({ message: item.message });
  });
  it('rejects a draft with a wrong amount', async () => {
    stub(() => gemini({ message: item.message!.replace('₹4,998', '₹4,000') }));
    expect((await message(post(ask))).status).toBe(502);
  });
  it('accepts only confirmed sample orders', async () => {
    const f = stub(() => gemini({ message: '' }));
    for (const body of [{}, { orderId: 'SAMPLE-1009', kind: 'REVIEW' }, { orderId: 'SAMPLE-1001', kind: 'FULFILLED_TWICE' }]) expect((await message(post(body))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('message fact check', () => {
  it('passes every template', () => {
    for (const c of cases) if (c.message) expect(messageProblem(c.message, c)).toBeUndefined();
  });
  it.each([
    ['order ID', (m: string) => m.replace('SAMPLE-1001', 'SAMPLE-1')],
    ['payment link', (m: string) => m.replace('[payment link]', '')],
    ['other link or contact', (m: string) => `${m} https://pay.test`],
    ['amount', (m: string) => `${m} Get Rs. 500 off.`],
  ])('catches a wrong %s', (problem, change) => {
    const item = cases.find((c) => c.order.id === 'SAMPLE-1001')!;
    expect(messageProblem(change(item.message!), item)).toBe(problem);
  });
});
