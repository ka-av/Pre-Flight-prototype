import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRESETS } from '../presets';
import { clearSavedReviews, mergeLlmReview, parseLlmReview, redact, runLiveReview } from './liveReview';
import { runSemanticReview } from './semanticReview';
import { decide, scan } from './verdict';

const safe = PRESETS[3].code.node;
const local = runSemanticReview(safe, 'node');
const finding = { line: 5, title: 't', why: 'w', blast_radius: 'b', fix: 'f' };
const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', async () => Response.json(body, { status }));
afterEach(() => {
  vi.unstubAllGlobals();
  clearSavedReviews();
});

describe('live review', () => {
  it('stays GREEN only when the model is confident and silent', () => {
    expect(decide([], mergeLlmReview(safe, [], local, { confident: true, findings: [] }).findings)).toBe('GREEN');
    expect(decide([], mergeLlmReview(safe, [], local, { confident: false, findings: [] }).findings)).toBe('YELLOW');
    expect(decide([], mergeLlmReview(safe, [], local, { confident: true, findings: [finding] }).findings)).toBe('YELLOW');
  });
  it('marks a line the rules already flagged instead of repeating it', () => {
    const { layer1, layer2, evidence } = scan(PRESETS[0].code.node, 'node');
    const red = layer1.find((f) => f.severity === 'RED')!;
    const out = mergeLlmReview(PRESETS[0].code.node, layer1, { findings: layer2, evidence }, { confident: true, findings: [{ ...finding, line: red.line }] });
    expect(out.findings).toHaveLength(layer2.length);
    expect(out.layer1.find((f) => f.id === red.id)).toMatchObject({ severity: 'RED', aiAlsoFlagged: true });
  });
  it('cannot remove a local finding', () => {
    const code = PRESETS[2].code.node;
    const before = runSemanticReview(code, 'node');
    const after = mergeLlmReview(code, [], before, { confident: true, findings: [] });
    expect(after.findings).toEqual(before.findings);
  });
  it.each([null, {}, { confident: 'yes', findings: [] }, { confident: true, findings: [{ line: 1 }] }, { confident: true }])('rejects malformed reply %j', (data) =>
    expect(parseLlmReview(data)).toBeUndefined(),
  );
  it('reports a short reason when the live review fails', async () => {
    reply({ error: 'Free Gemini limit reached' }, 429);
    expect(await runLiveReview(safe, 'node')).toEqual({ error: 'Free Gemini limit reached' });
    reply({ model: 'Gemini', review: { nope: true } });
    expect(await runLiveReview(safe, 'node')).toEqual({ error: 'Gemini gave no usable reply' });
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
    expect(await runLiveReview(safe, 'node')).toEqual({ error: 'Gemini could not be reached' });
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect(await runLiveReview(safe, 'node')).toEqual({ error: 'AI is not available here' });
  });
  it('reuses a good reply for the same code and never saves a failure', async () => {
    const fetcher = vi.fn(async () => Response.json({ model: 'Gemini X', review: { confident: true, findings: [] } }));
    vi.stubGlobal('fetch', fetcher);
    expect(await runLiveReview(safe, 'node')).toMatchObject({ saved: false, model: 'Gemini X' });
    expect(await runLiveReview(safe, 'node')).toMatchObject({ saved: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('removes secrets before sending, without moving lines', () => {
    const code = `const key_id = 'rzp_test_AbC123';\nconst key_secret = "s3cr3t-value";\nconst a = { webhookSecret: 'whsec 9' };\nconst name = 'Lamp';`;
    const out = redact(code);
    expect(out).not.toMatch(/AbC123|s3cr3t|whsec/);
    expect(out).toContain("'Lamp'");
    expect(out.split('\n')).toHaveLength(4);
    for (const lang of ['node', 'python'] as const) expect(redact(PRESETS[3].code[lang])).toBe(PRESETS[3].code[lang]);
  });
});
