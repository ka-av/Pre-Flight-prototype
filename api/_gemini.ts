/**
 * Small server-side client for the Gemini API. The key comes from the
 * GEMINI_API_KEY environment variable and never reaches the browser.
 */
const MODEL = { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' };
// It normally answers in about a second, so a quick second try beats a long wait.
const ATTEMPTS = 2;
const TIMEOUT_MS = 4_000;
const PAUSE_MS = 400;

export const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Per-visitor limits. Held in memory, so each server instance counts separately. */
const PER_MINUTE = 8;
const PER_DAY = 60;
const visits = new Map<string, number[]>();

function overLimit(request: Request): boolean {
  const visitor = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
  const now = Date.now();
  const recent = (visits.get(visitor) ?? []).filter((t) => now - t < 86_400_000);
  const blocked = recent.length >= PER_DAY || recent.filter((t) => now - t < 60_000).length >= PER_MINUTE;
  if (!blocked) recent.push(now);
  if (visits.size > 5000) visits.clear();
  visits.set(visitor, recent);
  return blocked;
}

/** Reasons to refuse a request before any AI call. */
export function refuse(request: Request): Response | undefined {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host') ?? new URL(request.url).host;
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) return fail(403, 'Requests from other sites are not allowed.');
  if (!process.env.GEMINI_API_KEY?.trim()) return fail(503, 'No AI key is set up');
  if (overLimit(request)) return fail(429, 'Visitor limit reached');
  return undefined;
}

interface Reply {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

/** Returns the parsed JSON reply and the model that wrote it, or an error Response. */
export async function askGemini(system: string, prompt: string, schema: object): Promise<{ data: unknown; model: string } | Response> {
  let problem = fail(502, 'Gemini is unavailable');
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL.id}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY!.trim() },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 6000,
            thinkingConfig: { thinkingLevel: 'LOW' },
            responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } },
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        // The status is enough to diagnose a problem. The code under review is never logged.
        console.error(`${MODEL.id} returned ${response.status}`);
        if (response.status === 429) return fail(429, 'Free Gemini limit reached');
        if (response.status < 500) return fail(502, 'Gemini rejected the request');
        problem = fail(502, 'Gemini is busy');
        continue;
      }
      const candidate = ((await response.json()) as Reply).candidates?.[0];
      const text = candidate?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
      if (candidate?.finishReason !== 'STOP' || !text) {
        problem = fail(502, 'Gemini gave no usable reply');
        continue;
      }
      return { data: JSON.parse(text), model: MODEL.name };
    } catch (error) {
      problem = error instanceof SyntaxError ? fail(502, 'Gemini gave no usable reply') : fail(504, 'Gemini took too long');
    }
  }
  return problem;
}
