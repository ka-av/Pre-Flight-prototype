import { runDeterministicRules } from './deterministicRules';
import { runSemanticReview, type SemanticReview } from './semanticReview';
import type { Finding, Language, ScanResult, Verdict } from './types';

export function decide(layer1: Finding[], layer2: Finding[]): Verdict {
  if (layer1.some((f) => f.severity === 'RED')) return 'RED';
  if ([...layer1, ...layer2].some((f) => f.severity !== 'NOTE')) return 'YELLOW';
  return 'GREEN';
}

/** Local scan: Layer 1 plus the simulated Layer 2. Synchronous and offline. */
export function scan(code: string, language: Language): ScanResult {
  const t0 = performance.now();
  const layer1 = runDeterministicRules(code, language);
  const t1 = performance.now();
  const review = runSemanticReview(code, language);
  const t2 = performance.now();
  return assemble(code, language, layer1, review, t1 - t0, t2 - t1);
}

export function assemble(
  code: string,
  language: Language,
  layer1: Finding[],
  review: SemanticReview,
  layer1Ms: number,
  layer2Ms: number,
  source: Pick<ScanResult, 'mode' | 'model' | 'savedReply' | 'fallback'> = { mode: 'simulated' },
): ScanResult {
  return { code, language, ...source, layer1, layer2: review.findings, evidence: review.evidence, verdict: decide(layer1, review.findings), layer1Ms, layer2Ms };
}
