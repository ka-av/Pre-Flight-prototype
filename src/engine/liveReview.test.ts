import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRESETS } from '../presets';
import { mergeLlmReview, parseLlmReview, runLiveReview } from './liveReview';
import { runSemanticReview } from './semanticReview';
import { decide } from './verdict';

const safe = PRESETS[3].code.node;
const local = runSemanticReview(safe, 'node');
const finding = { line: 5, title: 't', why: 'w', blast_radius: 'b', fix: 'f' };
const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', async () => Response.json(body, { status }));
afterEach(() => vi.unstubAllGlobals());

describe('live review', () => {
  it('stays GREEN only when the model is confident and silent', () => {
    expect(decide([], mergeLlmReview(safe, local, { confident: true, findings: [] }).findings)).toBe('GREEN');
    expect(decide([], mergeLlmReview(safe, local, { confident: false, findings: [] }).findings)).toBe('YELLOW');
    expect(decide([], mergeLlmReview(safe, local, { confident: true, findings: [finding] }).findings)).toBe('YELLOW');
  });
  it('cannot remove a local finding', () => {
    const code = PRESETS[2].code.node;
    const before = runSemanticReview(code, 'node');
    const after = mergeLlmReview(code, before, { confident: true, findings: [] });
    expect(after.findings).toEqual(before.findings);
  });
  it.each([null, {}, { confident: 'yes', findings: [] }, { confident: true, findings: [{ line: 1 }] }, { confident: true }])('rejects malformed reply %j', (data) =>
    expect(parseLlmReview(data)).toBeUndefined(),
  );
  it('fails closed on errors, bad JSON shapes and network failures', async () => {
    reply({ error: 'The API key was rejected.' }, 401);
    expect((await runLiveReview(safe, 'node', 'k')).findings).toMatchObject([{ rule: 'LLM_UNAVAILABLE', severity: 'YELLOW', why: 'The API key was rejected.' }]);
    reply({ nope: true });
    expect((await runLiveReview(safe, 'node', 'k')).findings[0].rule).toBe('LLM_UNAVAILABLE');
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
    expect((await runLiveReview(safe, 'node', 'k')).findings[0].rule).toBe('LLM_UNAVAILABLE');
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect((await runLiveReview(safe, 'node', 'k')).findings[0].rule).toBe('LLM_UNAVAILABLE');
  });
});
