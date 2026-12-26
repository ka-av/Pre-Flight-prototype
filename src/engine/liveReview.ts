/**
 * Layer 2, live mode. Gemini can only add warnings: local findings are kept.
 * If the live review fails, the scan falls back to the simulated reviewer and says so.
 */
import { dedupe, makeFinding } from './ruleCatalog';
import type { SemanticReview } from './semanticReview';
import type { Finding, Language } from './types';

export interface LlmFinding {
  line: number;
  title: string;
  why: string;
  blast_radius: string;
  fix: string;
}

export interface LlmReview {
  confident: boolean;
  findings: LlmFinding[];
}

export type LiveReply = { review: LlmReview; model: string; saved: boolean } | { error: string };

export function parseLlmReview(data: unknown): LlmReview | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { confident, findings } = data as Record<string, unknown>;
  if (typeof confident !== 'boolean' || !Array.isArray(findings)) return undefined;
  const valid = findings.every(
    (f) => typeof f === 'object' && f !== null && Number.isInteger(f.line) && ['title', 'why', 'blast_radius', 'fix'].every((k) => typeof f[k] === 'string'),
  );
  return valid ? { confident, findings: findings as LlmFinding[] } : undefined;
}

/** Adds Gemini's findings as warnings. One on a line the rules already flagged marks that card instead of repeating it. */
export function mergeLlmReview(code: string, layer1: Finding[], local: SemanticReview, review: LlmReview): SemanticReview & { layer1: Finding[] } {
  const lines = code.split('\n').length;
  const near = (line: number) => (f: Finding) => f.severity !== 'NOTE' && Math.abs(f.line - line) <= 1;
  const mark = (list: Finding[]) => list.map((f) => (review.findings.some((r) => near(r.line)(f)) ? { ...f, aiAlsoFlagged: true } : f));
  const extra: Finding[] = review.findings.filter((r) => ![...layer1, ...local.findings].some(near(r.line))).map((f) =>
    makeFinding('LLM_FINDING', 'YELLOW', Math.min(Math.max(f.line, 1), lines), f.why, { title: f.title, blastRadius: f.blast_radius, fixHint: f.fix, source: 'llm' }),
  );
  if (!review.confident && !review.findings.length)
    extra.push(makeFinding('LLM_FINDING', 'YELLOW', 1, 'The model could not confirm that this code is safe and gave no specific reason.', { title: 'Gemini is not confident', source: 'llm' }));
  return { layer1: mark(layer1), findings: dedupe([...mark(local.findings), ...extra]), evidence: local.evidence };
}

/** Removes keys and secrets before code leaves the browser. Line numbers stay the same. */
export function redact(code: string): string {
  return code
    .replace(/\b(rzp_(?:test|live)_)\w+/g, '$1REDACTED')
    .replace(/((?:secret|passw(?:or)?d|token|api_?key)\w*["']?\s*[:=]\s*)(["'`])((?:(?!\2)[^\n])+)\2/gi, '$1$2REDACTED$2');
}

/** Calls one of this app's AI endpoints. Any failure becomes a short reason to show the user. */
export async function callApi(path: string, body: object, signal?: AbortSignal): Promise<{ data: Record<string, unknown> } | { error: string }> {
  const timeout = AbortSignal.timeout(12_000);
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.headers.get('content-type')?.includes('application/json')) return { error: 'AI is not available here' };
    const data = (await response.json()) as Record<string, unknown> | null;
    if (!response.ok || !data) return { error: typeof data?.error === 'string' ? data.error : 'Gemini is unavailable' };
    return { data };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { error: timeout.aborted ? 'Gemini took too long' : 'Gemini could not be reached' };
  }
}

// The same code gets the same review again, which saves the shared free quota.
const saved = new Map<string, { review: LlmReview; model: string }>();
export const clearSavedReviews = () => saved.clear();

export async function runLiveReview(code: string, language: Language, signal?: AbortSignal): Promise<LiveReply> {
  const key = `${language}\n${code}`;
  const earlier = saved.get(key);
  if (earlier) return { ...earlier, saved: true };
  const reply = await callApi('/api/review', { code: redact(code), language }, signal);
  if ('error' in reply) return reply;
  const review = parseLlmReview(reply.data.review);
  if (!review) return { error: 'Gemini gave no usable reply' };
  const entry = { review, model: typeof reply.data.model === 'string' ? reply.data.model : 'Gemini' };
  saved.set(key, entry);
  return { ...entry, saved: false };
}
