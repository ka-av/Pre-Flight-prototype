export type Language = 'node' | 'python';
export type Severity = 'RED' | 'YELLOW' | 'NOTE';
export type Verdict = 'RED' | 'YELLOW' | 'GREEN';
export type ReviewMode = 'simulated' | 'live';

export type Layer1Rule =
  | 'HARDCODED_KEY'
  | 'MISSING_SIGNATURE_CHECK'
  | 'CLIENT_TRUSTED_AMOUNT'
  | 'WEBHOOK_PARSED_BODY'
  | 'INSECURE_CALLBACK';

export type Layer2Rule =
  | 'FULFILL_ON_REDIRECT'
  | 'MISSING_IDEMPOTENCY'
  | 'WRONG_SECRET_SCOPE'
  | 'NON_CONSTANT_TIME_COMPARE'
  | 'CLIENT_ORDER_ID'
  | 'UNCAPTURED_EVENT'
  | 'INSUFFICIENT_CONTEXT'
  | 'LLM_FINDING';

export type RuleId = Layer1Rule | Layer2Rule;

export interface Finding {
  id: string;
  rule: RuleId;
  layer: 1 | 2;
  severity: Severity;
  /** 1-based line in the scanned code. */
  line: number;
  title: string;
  /** Why this was flagged, in terms of the code. */
  why: string;
  /** What breaks in production, in plain English. */
  blastRadius: string;
  fixHint: string;
  /** Character range of the offending expression, used by mechanical fixes. */
  range?: [number, number];
  source?: 'local' | 'llm';
  /** Gemini reported a problem on this line too. */
  aiAlsoFlagged?: boolean;
}

export interface ScanResult {
  code: string;
  language: Language;
  verdict: Verdict;
  /** What produced this result: 'live' only when Gemini answered. */
  mode: ReviewMode;
  /** The Gemini model that answered. */
  model?: string;
  /** True when the AI reply was reused from an earlier scan of the same code. */
  savedReply?: boolean;
  /** Why the live review was not used. */
  fallback?: string;
  layer1: Finding[];
  layer2: Finding[];
  /** Positive evidence found by Layer 2. GREEN requires all of it. */
  evidence: string[];
  layer1Ms: number;
  layer2Ms: number;
}
