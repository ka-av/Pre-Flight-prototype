/**
 * Layer 2, live mode. The model can only add warnings: local findings are kept,
 * and any failure becomes a YELLOW finding.
 */
import { dedupe, makeFinding } from './ruleCatalog';
import { runSemanticReview, type SemanticReview } from './semanticReview';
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

export function parseLlmReview(data: unknown): LlmReview | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { confident, findings } = data as Record<string, unknown>;
  if (typeof confident !== 'boolean' || !Array.isArray(findings)) return undefined;
  const valid = findings.every(
    (f) => typeof f === 'object' && f !== null && Number.isInteger(f.line) && ['title', 'why', 'blast_radius', 'fix'].every((k) => typeof f[k] === 'string'),
  );
  return valid ? { confident, findings: findings as LlmFinding[] } : undefined;
}

export function mergeLlmReview(code: string, local: SemanticReview, review: LlmReview | undefined, error?: string): SemanticReview {
  const extra: Finding[] = [];
  const lines = code.split('\n').length;
  if (!review) extra.push(makeFinding('LLM_UNAVAILABLE', 'YELLOW', 1, error ?? 'The model returned a reply that could not be read.'));
  else {
    for (const f of review.findings) {
      extra.push(
        makeFinding('LLM_FINDING', 'YELLOW', Math.min(Math.max(f.line, 1), lines), f.why, { title: f.title, blastRadius: f.blast_radius, fixHint: f.fix, source: 'llm' }),
      );
    }
    if (!review.confident && !review.findings.length)
      extra.push(makeFinding('LLM_FINDING', 'YELLOW', 1, 'The model could not confirm that this code is safe and gave no specific reason.', { title: 'Live LLM is not confident', source: 'llm' }));
  }
  return { findings: dedupe([...local.findings, ...extra]), evidence: local.evidence };
}

export async function runLiveReview(code: string, language: Language, apiKey: string, signal?: AbortSignal): Promise<SemanticReview> {
  const local = runSemanticReview(code, language);
  try {
    const response = await fetch('/api/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-llm-key': apiKey },
      body: JSON.stringify({ code, language }),
      signal,
    });
    const isJson = response.headers.get('content-type')?.includes('application/json');
    const data = isJson ? await response.json() : undefined;
    if (!response.ok || !isJson) return mergeLlmReview(code, local, undefined, data?.error ?? 'The /api/review endpoint is not available here. Run the app with `vercel dev` or use the deployed site.');
    return mergeLlmReview(code, local, parseLlmReview(data));
  } catch (error) {
    if (signal?.aborted) throw error;
    return mergeLlmReview(code, local, undefined, 'The request to the live reviewer failed.');
  }
}
