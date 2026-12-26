/**
 * Layer 1: deterministic gate. No LLM, no network, no randomness.
 *
 * RED means the violation is visible in the code. When a rule applies but the
 * deciding value is out of sight, the finding is YELLOW instead of being skipped.
 */
import { lineAt } from './lexer';
import { dedupe, makeFinding } from './ruleCatalog';
import { buildProgram, FULFIL, findIn, opaqueCalls, type Program, type Route } from './routes';
import { amountArgument, amountOrigin, assignments, bodyOrigin, callAt, globalJsonBefore, isEnforced, secretOrigin, signatureChecks } from './trace';
import type { Finding, Language } from './types';

export function runDeterministicRules(code: string, language: Language): Finding[] {
  const p = buildProgram(code, language);
  return dedupe([
    ...hardcodedKey(p),
    ...missingSignatureCheck(p),
    ...clientTrustedAmount(p),
    ...webhookParsedBody(p),
    ...insecureCallback(p),
  ]);
}

const at = (p: Program, index: number) => lineAt(p.source, index);

const SECRET_NAME = /(key_?secret|webhook_?secret|api_?secret|razorpay_?secret|rzp_?secret|^secret)$/i;

function hardcodedKey(p: Program): Finding[] {
  const out: Finding[] = [];
  const red = (span: [number, number], why: string, extra = {}) => out.push(makeFinding('HARDCODED_KEY', 'RED', at(p, span[0]), why, { range: span, ...extra }));
  const reported = (index: number) => out.some((f) => f.range && index >= f.range[0] && index < f.range[1]);

  for (const s of p.strings) {
    const key = s.value.match(/rzp_(test|live)_(\w*)/);
    if (!key) continue;
    if (key[2]) {
      red([s.start, s.end], `A literal rzp_${key[1]}_ Key ID is written into the source.`, {
        title: `Hardcoded rzp_${key[1]}_ key`,
        blastRadius:
          key[1] === 'test'
            ? 'If this test key ships, checkout runs in test mode in production: orders look paid but no money arrives.'
            : 'The live key is tied to this file, so rotating it after a leak needs a code change and a deploy while payments are at risk.',
        fixHint: 'Read the Key ID from an environment variable so test and live never mix.',
      });
    } else if (!/(startsWith|startswith|includes|test|match)\s*\(\s*$/.test(p.bare.slice(Math.max(0, s.start - 24), s.start))) {
      out.push(makeFinding('HARDCODED_KEY', 'YELLOW', at(p, s.start), 'A key is being assembled from an rzp_ prefix, so its real value cannot be checked.', { title: 'Razorpay key built at runtime' }));
    }
  }

  for (const s of p.strings) {
    if (reported(s.start) || s.value.length < 6 || /^(process\.env|os\.environ)/.test(s.value)) continue;
    const before = p.code.slice(Math.max(0, s.start - 80), s.start);
    const name = before.match(/([\w$]+)['"]?\]?\s*(?::(?!:)|=(?!=))\s*[bru]?$/)?.[1];
    const isEnvName = /(environ\s*\[|environ\.get\(|getenv\(|process\.env\[)\s*$/.test(before);
    if (name && SECRET_NAME.test(name) && !isEnvName) red([s.start, s.end], `${name} is set to a string literal.`);
  }

  // Values that reach the Razorpay client or an HMAC key.
  const inspect = (span: [number, number] | undefined, label: string, route?: Route) => {
    if (!span) return;
    const origin = secretOrigin(p, span, route);
    if (origin.kind === 'literal' && origin.span && !reported(origin.span[0])) red(origin.span, `${label} is a string literal.`);
    if (origin.kind === 'dynamic')
      out.push(
        makeFinding('HARDCODED_KEY', 'YELLOW', at(p, span[0]), `${label} comes from \`${p.source.slice(...span)}\`, and its source is not visible here.`, {
          title: 'Cannot see where this secret comes from',
          blastRadius: 'If the hidden value is a literal or the wrong key, signatures can be forged or every payment check fails.',
          fixHint: 'Read it directly from an environment variable, or confirm where the value comes from and sign off.',
        }),
      );
  };

  if (p.language === 'node') {
    for (const m of p.bare.matchAll(/\bnew\s+Razorpay\s*\(/g)) {
      const call = callAt(p, m.index, 'Razorpay');
      for (const prop of ['key_id', 'key_secret']) {
        const found = p.source.slice(m.index, call.end).match(new RegExp(`\\b${prop}\\s*:\\s*`));
        if (!found) continue;
        const start = m.index + found.index! + found[0].length;
        let end = start;
        for (let depth = 0; end < call.end; end++) {
          const c = p.bare[end];
          if ('([{'.includes(c)) depth++;
          else if (')]}'.includes(c) && depth-- === 0) break;
          else if (c === ',' && depth === 0) break;
        }
        inspect([start, start + p.source.slice(start, end).trimEnd().length], prop);
      }
    }
  } else {
    for (const m of p.bare.matchAll(/\brazorpay\s*\.\s*Client\s*\(\s*auth\s*=\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const inner = callAt(p, open, 'auth');
      inspect(inner.args[0], 'key_id');
      inspect(inner.args[1], 'key_secret');
    }
  }
  for (const route of p.routes) for (const check of signatureChecks(p, route)) inspect(check.secret, 'The HMAC secret', route);
  return out;
}

const VERIFY_NAME = /verif|valid|auth|check|sign|guard|protect/i;

function missingSignatureCheck(p: Program): Finding[] {
  const out: Finding[] = [];
  for (const route of p.routes) {
    if (route.role !== 'webhook' && route.role !== 'callback') continue;
    const label = route.role === 'webhook' ? 'webhook' : 'payment verification';
    const checks = signatureChecks(p, route);

    if (checks.length) {
      if (!checks.some((c) => isEnforced(p, route, c)))
        out.push(
          makeFinding('MISSING_SIGNATURE_CHECK', 'RED', at(p, checks[0].call.at), `A signature is computed in the ${label} route ${route.path}, but a mismatch never stops the request.`, {
            title: 'Signature result is ignored',
          }),
        );
      continue;
    }

    const calls = opaqueCalls(p, route);
    const guards = [...route.opaqueGuards, ...p.opaqueGlobals];
    const fulfilsInline = findIn(p, route, FULFIL).length > 0;
    const maybeVerifier = calls.filter((c) => VERIFY_NAME.test(c.name));
    const hidden = guards.length ? guards : (fulfilsInline ? maybeVerifier : calls).map((c) => `${c.name}()`);

    if (hidden.length || (!fulfilsInline && !p.selfContained)) {
      const reason = hidden.length ? `It could be done by ${list(hidden)}, which ${hidden.length > 1 ? 'are' : 'is'} not shown` : 'The app setup and its middleware are not shown';
      out.push(
        makeFinding('MISSING_SIGNATURE_CHECK', 'YELLOW', at(p, route.at), `No HMAC check is visible for the ${label} route ${route.path}. ${reason}.`, {
          title: 'Cannot verify signature middleware from partial context',
        }),
      );
    } else {
      out.push(makeFinding('MISSING_SIGNATURE_CHECK', 'RED', at(p, route.at), `The ${label} route ${route.path} acts on the request without any HMAC-SHA256 or Razorpay SDK signature check.`));
    }
  }
  return out;
}

function clientTrustedAmount(p: Program): Finding[] {
  const out: Finding[] = [];
  for (const m of p.bare.matchAll(/\b(orders?|paymentLinks?|payment_links?)\s*\.\s*create\s*\(/g)) {
    // Only Razorpay order calls, not a database model named Order.
    const lead = p.bare.slice(Math.max(0, m.index - 40), m.index);
    const args = p.source.slice(m.index, callAt(p, m.index, 'create').end);
    const isRazorpay = /(razorpay|rzp|client|instance)\w*\s*\.\s*$/i.test(lead) || /\bcurrency\b/.test(args);
    if (!isRazorpay) continue;

    const call = callAt(p, m.index, 'create');
    const amount = amountArgument(p, call);
    const route = p.routes.find((r) => m.index >= r.span[0] && m.index < r.span[1]);
    if (amount === 'spread-client') {
      out.push(makeFinding('CLIENT_TRUSTED_AMOUNT', 'RED', at(p, m.index), 'The whole request body is passed into order creation, including any amount the client sends.'));
      continue;
    }
    if (!amount) {
      out.push(makeFinding('CLIENT_TRUSTED_AMOUNT', 'YELLOW', at(p, m.index), 'The amount passed to order creation is not visible in this snippet.', { title: 'Cannot see where the amount comes from' }));
      continue;
    }
    const origin = amountOrigin(p, amount.span, route);
    const text = p.source.slice(...amount.span).trim();
    if (origin === 'client') {
      const name = text.match(/^[\w$]+$/)?.[0];
      const source = name ? assignments(p, name, amount.span[0]).pop() : undefined;
      out.push(
        makeFinding('CLIENT_TRUSTED_AMOUNT', 'RED', at(p, amount.span[0]), `\`${text}\` is taken from the request${source ? ` on line ${at(p, source.at)}` : ''} and sent to Razorpay without a server-side price lookup.`),
      );
    } else if (origin === 'unknown') {
      out.push(makeFinding('CLIENT_TRUSTED_AMOUNT', 'YELLOW', at(p, amount.span[0]), `\`${text}\` depends on code that is not shown, so it may still come from the client.`, { title: 'Cannot see where the amount comes from' }));
    } else if (origin === 'quantity' && !/isInteger|isSafeInteger|\.isdigit\(/.test(p.source)) {
      out.push(
        makeFinding('CLIENT_TRUSTED_AMOUNT', 'YELLOW', at(p, amount.span[0]), `\`${text}\` multiplies a server price by a client quantity that is not checked to be a whole number.`, {
          title: 'Client quantity is not validated',
          blastRadius: 'A quantity of 0.01 would turn a ₹4,999 order into a ₹49.99 one.',
          fixHint: 'Reject quantities that are not positive whole numbers.',
        }),
      );
    }
  }
  return out;
}

function webhookParsedBody(p: Program): Finding[] {
  const out: Finding[] = [];
  for (const route of p.routes) {
    if (route.role !== 'webhook') continue;
    for (const check of signatureChecks(p, route)) {
      if (/payment/i.test(check.sdkName ?? '')) continue;
      const { origin, span } = bodyOrigin(p, check.body, route);
      const index = span?.[0] ?? check.call.at;
      const text = span ? p.source.slice(...span) : 'The body';
      if (origin === 'parsed') out.push(makeFinding('WEBHOOK_PARSED_BODY', 'RED', at(p, index), `\`${text}\` is parsed JSON, not the raw bytes Razorpay signed.`, { range: span }));
      if (origin === 'unknown') {
        const order = route.rawBodyParser && globalJsonBefore(p, route);
        out.push(
          makeFinding(
            'WEBHOOK_PARSED_BODY',
            'YELLOW',
            at(p, index),
            order
              ? 'express.json() is registered before this route, so it may consume the body before express.raw() sees it.'
              : `Cannot tell whether \`${text}\` holds the raw request bytes.`,
            { title: order ? 'JSON parser runs before the raw body parser' : 'Cannot confirm the raw body is used' },
          ),
        );
      }
    }
  }
  return out;
}

function insecureCallback(p: Program): Finding[] {
  const out: Finding[] = [];
  for (const s of p.strings) {
    for (const m of s.value.matchAll(/http:\/\/[^\s'"<>]*/g)) {
      const lineStart = p.code.lastIndexOf('\n', s.start) + 1;
      const context = p.code.slice(lineStart, s.start) + m[0];
      if (!/callback|webhook|redirect|return_?url|notify|hook|payment|verify|razorpay/i.test(context)) continue;
      const local = /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/.test(m[0]);
      const span: [number, number] = [s.start, s.end];
      out.push(
        local
          ? makeFinding('INSECURE_CALLBACK', 'YELLOW', at(p, s.start), `${m[0]} is a local development URL.`, {
              title: 'Local callback URL',
              blastRadius: 'If this ships, customers are sent to their own machine after paying and webhooks never arrive.',
              fixHint: 'Read the base URL from an environment variable and use https:// in production.',
            })
          : makeFinding('INSECURE_CALLBACK', 'RED', at(p, s.start), `${m[0]} is not encrypted.`, { range: span }),
      );
    }
  }
  return out;
}

export const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
