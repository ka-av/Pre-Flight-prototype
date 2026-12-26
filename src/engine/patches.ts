import { PRESETS } from '../presets';
import type { Finding, Language, ScanResult } from './types';

export interface Patch {
  code: string;
  /** `reviewed`: written for this preset. `mechanical`: safe automatic edits only. */
  kind: 'reviewed' | 'mechanical';
  /** Findings that still need a person after the patch is applied. */
  manual: Finding[];
}

export function buildPatch(result: ScanResult): Patch | undefined {
  const { code, language } = result;
  const preset = PRESETS.find((p) => p.code[language] === code);
  if (preset?.patched) return { code: preset.patched[language], kind: 'reviewed', manual: [] };

  const findings = [...result.layer1, ...result.layer2].filter((f) => f.severity !== 'NOTE');
  const edits: Array<{ range: [number, number]; text: string }> = [];
  const manual: Finding[] = [];
  for (const f of findings) {
    const text = f.range && replacement(f, code, language);
    const overlaps = f.range && edits.some((e) => f.range![0] < e.range[1] && e.range[0] < f.range![1]);
    if (f.range && text !== undefined && !overlaps) edits.push({ range: f.range, text });
    else manual.push(f);
  }
  if (!edits.length) return undefined;

  let patched = code;
  for (const { range, text } of edits.sort((a, b) => b.range[0] - a.range[0])) patched = patched.slice(0, range[0]) + text + patched.slice(range[1]);
  if (language === 'python' && /\bos\.environ\[/.test(patched) && !/^\s*import os\b|^\s*import .*\bos\b/m.test(patched)) patched = `import os\n${patched}`;
  return patched === code ? undefined : { code: patched, kind: 'mechanical', manual };
}

/** Only edits whose result does not depend on code we cannot see. */
function replacement(f: Finding, code: string, language: Language): string | undefined {
  const [from, to] = f.range!;
  const text = code.slice(from, to);
  const env = (name: string) => (language === 'node' ? `process.env.${name}` : `os.environ["${name}"]`);

  switch (f.rule) {
    case 'HARDCODED_KEY': {
      if (!/^(['"`]).*\1$/s.test(text)) return undefined;
      if (/^.rzp_(test|live)_\w+.$/.test(text)) return env('RAZORPAY_KEY_ID');
      if (/rzp_(test|live)_/.test(text)) return undefined;
      const before = code.slice(Math.max(0, from - 60), from);
      // `process.env.X || 'literal'` needs the fallback removed, not replaced.
      if (/(\|\||\?\?|,)\s*$/.test(before) && /(process\.env|environ|getenv)[^\n]*$/.test(before)) return undefined;
      return env(/webhook/i.test(before.split('\n').pop()!) ? 'RAZORPAY_WEBHOOK_SECRET' : 'RAZORPAY_KEY_SECRET');
    }
    case 'INSECURE_CALLBACK':
      return text.replace(/http:\/\//g, 'https://');
    case 'WEBHOOK_PARSED_BODY':
      // Flask keeps the raw bytes available. Express needs a route change, so that stays manual.
      return language === 'python' && /^json\.dumps\(.*\)(\.encode\([^()]*\))?$/s.test(text) && /\.encode\(/.test(text) ? 'request.get_data()' : undefined;
    case 'WRONG_SECRET_SCOPE':
      if (/API Key Secret\. Razorpay signs webhooks/.test(f.why)) return env('RAZORPAY_WEBHOOK_SECRET');
      if (/Webhook Secret\. Razorpay signs Checkout/.test(f.why)) return env('RAZORPAY_KEY_SECRET');
      return undefined;
    case 'NON_CONSTANT_TIME_COMPARE': {
      const m = language === 'python' && text.match(/^(.+?)\s*(==|!=)\s*(.+)$/s);
      return m ? `${m[2] === '!=' ? 'not ' : ''}hmac.compare_digest(${m[1]} or "", ${m[3]} or "")` : undefined;
    }
    default:
      return undefined;
  }
}
