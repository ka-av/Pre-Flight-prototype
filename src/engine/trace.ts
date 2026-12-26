import { matchBracket, splitArgs } from './lexer';
import { escapeRe, findIn, pythonBlockEnd, statementEnd, type FunctionDef, type Program, type Route, type Span } from './routes';

const REQUEST_DATA = /^(?:req(?:uest)?|ctx\.request)\s*\??\.\s*(body|query|params|json|form|args|values|data|get_json)\b/;
const CLIENT_QUANTITY = /(qty|quantity|count|units|seats)\W*$/i;
const DATA_ACCESS = /\.\s*(find\w*|get\w*|query|select\w*|execute|fetch\w*|first|one|one_or_none|scalar\w*|filter\w*|lookup\w*)\s*\(/;
const TRANSPARENT = /^(Math\.\w+|Number|parseInt|parseFloat|String|BigInt|int|float|round|str|Decimal|abs|max|min|sum|Buffer\.from)$/;

export type AmountOrigin = 'client' | 'quantity' | 'unknown' | 'safe';
export type BodyOrigin = 'raw' | 'parsed' | 'unknown';

const RANK: Record<AmountOrigin, number> = { safe: 0, quantity: 1, unknown: 2, client: 3 };
const worst = (list: AmountOrigin[]): AmountOrigin => list.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'safe' as AmountOrigin);

export const textOf = (p: Program, [a, b]: Span) => p.source.slice(a, b);

/** The innermost function around an index, or undefined at module level. */
export function enclosing(p: Program, at: number): FunctionDef | undefined {
  return p.functions.filter((f) => at >= f.span[0] && at < f.span[1]).sort((a, b) => a.span[1] - a.span[0] - (b.span[1] - b.span[0]))[0];
}

/** The scope searched for local assignments: the function or route around `at`. */
function scopeOf(p: Program, at: number): Span {
  const fn = enclosing(p, at);
  if (fn) return fn.span;
  return p.routes.find((r) => at >= r.span[0] && at < r.span[1])?.span ?? [0, p.source.length];
}

interface Assignment {
  value: Span;
  at: number;
}

export function assignments(p: Program, name: string, at: number): Assignment[] {
  const search = ([from, to]: Span): Assignment[] => {
    const text = p.bare.slice(from, to);
    const re = new RegExp(`(?<![\\w$.])${escapeRe(name)}\\s*(?::\\s*[\\w<>\\[\\]]+\\s*)?=(?![=>])\\s*`, 'g');
    return [...text.matchAll(re)]
      .map((m) => {
        const start = from + m.index + m[0].length;
        return { at: from + m.index, value: [start, statementEnd(p.bare, start, p.language)] as Span };
      })
      .filter((a) => a.at < at && !insideCall(p, a.at));
  };
  const scope = scopeOf(p, at);
  const local = search(scope);
  if (local.length || (scope[0] === 0 && scope[1] === p.source.length)) return local;
  return search([0, p.source.length]).filter((a) => !enclosing(p, a.at) && !p.routes.some((r) => a.at >= r.span[0] && a.at < r.span[1]));
}

/** True for Python keyword arguments, which look like assignments. */
function insideCall(p: Program, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = p.bare[i];
    if (c === ')' || c === ']') depth++;
    else if (c === '(' || c === '[') {
      if (depth-- === 0) return p.language === 'python';
    } else if (c === '{' || c === '}' || c === ';') return false;
  }
  return false;
}

/** `const { amount } = req.body` returns the span of `req.body`. */
function destructuredFrom(p: Program, name: string, at: number): Span | undefined {
  const [from, to] = scopeOf(p, at);
  for (const m of p.bare.slice(from, to).matchAll(/\{([^{}]*)\}\s*=\s*/g)) {
    const names = m[1].split(',').map((s) => s.split('=')[0].split(':').pop()!.trim());
    if (!names.includes(name)) continue;
    const start = from + m.index + m[0].length;
    return [start, statementEnd(p.bare, start, p.language)];
  }
  return undefined;
}

export interface Call {
  callee: string;
  at: number;
  end: number;
  args: Span[];
}

export function callAt(p: Program, at: number, callee: string): Call {
  const open = p.bare.indexOf('(', at);
  const close = matchBracket(p.bare, open);
  return { callee, at, end: Math.min(close + 1, p.source.length), args: splitArgs(p.bare, open + 1, close) };
}

/** Follows a parameter back to the arguments passed by code this route reaches. */
function callerArgs(p: Program, route: Route | undefined, fn: FunctionDef, name: string): Span[] {
  const index = fn.params.indexOf(name);
  if (index === -1) return [];
  const re = new RegExp(`(?<![\\w$.])${escapeRe(fn.name)}\\s*\\(`, 'g');
  const matches = route ? findIn(p, route, re, 'bare') : [...p.bare.matchAll(re)];
  return matches
    .filter((m) => m.index < fn.span[0] || m.index >= fn.span[1])
    .map((m) => callAt(p, m.index, fn.name))
    .flatMap((c) => {
      const keyword = c.args.find(([a, b]) => new RegExp(`^${escapeRe(name)}\\s*=(?!=)`).test(p.bare.slice(a, b)));
      if (keyword) return [[p.bare.indexOf('=', keyword[0]) + 1, keyword[1]] as Span];
      return c.args[index] ? [c.args[index]] : [];
    });
}

// ---------------------------------------------------------------------------
// Amount tracing
// ---------------------------------------------------------------------------

/** Splits an expression into identifier chains such as `items.reduce(...)`. */
function chains(p: Program, [from, to]: Span): Span[] {
  const out: Span[] = [];
  let i = from;
  while (i < to) {
    if (!/[A-Za-z_$]/.test(p.bare[i]) || /[\w$]/.test(p.bare[i - 1] ?? '')) {
      i++;
      continue;
    }
    const start = i;
    for (;;) {
      while (i < to && /[\w$]/.test(p.bare[i])) i++;
      const next = p.bare.slice(i, to).match(/^\s*(\?\.|\.)\s*(?=[A-Za-z_$[(])/);
      if (next) i += next[0].length;
      else if (p.bare[i] === '(' || p.bare[i] === '[') i = Math.min(matchBracket(p.bare, i) + 1, to);
      else break;
    }
    if (i === start) i++;
    out.push([start, i]);
  }
  return out;
}

const KEYWORD = /^(await|async|new|const|let|return|if|else|or|and|not|in|for|None|True|False|true|false|null|undefined|typeof|lambda)$/;

export function amountOrigin(p: Program, span: Span, route?: Route, depth = 0): AmountOrigin {
  if (depth > 8) return 'unknown';
  return worst(chains(p, span).map((c) => chainOrigin(p, c, route, depth)));
}

function chainOrigin(p: Program, span: Span, route: Route | undefined, depth: number): AmountOrigin {
  const bare = p.bare.slice(...span);
  const source = textOf(p, span);
  if (KEYWORD.test(bare)) return 'safe';

  if (REQUEST_DATA.test(bare)) {
    const callback = /=>|\blambda\b/.test(bare);
    if (callback) return /\.\s*(price|amount|total)\b|\[\s*['"](price|amount|total)/i.test(source) ? 'client' : 'unknown';
    return CLIENT_QUANTITY.test(lastKey(source)) ? 'quantity' : 'client';
  }

  const callee = bare.match(/^([\w$.]+)\s*\(/)?.[1];
  if (callee && TRANSPARENT.test(callee)) {
    const open = span[0] + bare.indexOf('(');
    const close = matchBracket(p.bare, open);
    const inner = amountOrigin(p, [open + 1, close], route, depth + 1);
    const bounded = /^(parseInt|int)$/.test(callee);
    return bounded && inner === 'quantity' ? 'safe' : inner;
  }
  if (/^process\.env\b|^os\.(environ|getenv)\b/.test(bare)) return 'safe';
  const root = bare.match(/^[\w$]+/)![0];
  // `db.products.get(id)` is a lookup, but `data.get("amount")` on a request body is not.
  if (DATA_ACCESS.test(bare)) {
    const receiver = assignments(p, root, span[0]).pop();
    const fromRequest = receiver && ['client', 'quantity'].includes(amountOrigin(p, receiver.value, route, depth + 1));
    if (!fromRequest) return 'safe';
  }
  const local = p.functions.find((f) => f.name === root);
  if (local && callee === root) {
    const returns = [...p.bare.slice(...local.body).matchAll(/\breturn\s+/g)].map((m) => {
      const start = local.body[0] + m.index + m[0].length;
      return [start, statementEnd(p.bare, start, p.language)] as Span;
    });
    if (!returns.length && p.bare[local.body[0]] !== '{') returns.push(local.body);
    return returns.length ? worst(returns.map((r) => amountOrigin(p, r, route, depth + 1))) : 'unknown';
  }

  const source_ = destructuredFrom(p, root, span[0]);
  if (source_) {
    const from = p.bare.slice(...source_);
    if (REQUEST_DATA.test(from.replace(/^await\s+/, ''))) return CLIENT_QUANTITY.test(root) ? 'quantity' : 'client';
    return amountOrigin(p, source_, route, depth + 1);
  }

  const found = assignments(p, root, span[0]);
  if (found.length) {
    const value = found[found.length - 1].value;
    if (/^[{[]/.test(p.bare.slice(...value)) && /^[\w$]+\s*[.[]/.test(bare)) return literalTableOrigin(p, value, route, depth);
    const last = amountOrigin(p, value, route, depth + 1);
    const earlier = worst(found.slice(0, -1).map((a) => amountOrigin(p, a.value, route, depth + 1)));
    // `payload = request.json` then `payload["quantity"]`
    if (last === 'client' && CLIENT_QUANTITY.test(lastKey(source))) return 'quantity';
    // `body.items.map(...)`: what reaches the price depends on the callback.
    if (last === 'client' && /=>|\blambda\b/.test(bare) && !/\.\s*(price|amount|total)\b|\[\s*['"](price|amount|total)/i.test(source)) return 'unknown';
    // An earlier client value may survive a conditional overwrite.
    if (last === 'safe' && earlier === 'client') return 'unknown';
    return last;
  }

  const fn = enclosing(p, span[0]);
  if (fn?.params.includes(root)) {
    const args = callerArgs(p, route, fn, root);
    return args.length ? worst(args.map((a) => amountOrigin(p, a, route, depth + 1))) : 'unknown';
  }
  return 'unknown';
}

/** The final property of an access chain: `data["qty"]`, `data.get("qty", 1)`, `body.qty`. */
function lastKey(source: string): string {
  return source.match(/['"]([\w-]+)['"](?:\s*,[^)]*)?\s*[\])]\s*$/)?.[1] ?? source.match(/([\w$]+)\W*$/)?.[1] ?? '';
}

/** `PRICES[sku]` is as trustworthy as the values written in the PRICES table. */
function literalTableOrigin(p: Program, [from, to]: Span, route: Route | undefined, depth: number): AmountOrigin {
  if (depth > 8) return 'unknown';
  const items = splitArgs(p.bare, from + 1, matchBracket(p.bare, from));
  return worst(
    items.map(([a, b]) => {
      const key = p.bare.slice(a, b).match(/^(['"][^'"]*['"]|[\w$]+)\s*:\s*/);
      const start = key ? a + key[0].length : a;
      return p.bare[start] === '{' ? literalTableOrigin(p, [start, Math.min(b, to)], route, depth + 1) : amountOrigin(p, [start, b], route, depth + 1);
    }),
  );
}

/** Finds the `amount` value passed to an order or payment link creation call. */
export function amountArgument(p: Program, call: Call): { span: Span; shorthand?: boolean } | 'spread-client' | undefined {
  const inObject = ([a, b]: Span, at: number): { span: Span } | 'spread-client' | undefined => {
    const text = p.source.slice(a, b);
    if (/\.\.\.\s*req\.body|\*\*\s*request\./.test(text) || REQUEST_DATA.test(text)) return 'spread-client';
    const open = p.bare.slice(a, b).search(/[{(]/);
    if (open !== -1) {
      for (const [x, y] of splitArgs(p.bare, a + open + 1, matchBracket(p.bare, a + open))) {
        const prop = p.source.slice(x, y);
        const m = prop.match(/^['"]?amount['"]?\s*[:=]\s*/);
        if (m) return { span: [x + m[0].length, y] };
        if (/^amount$/.test(prop)) return { span: [x, y] };
      }
    }
    if (/^[\w$]+$/.test(text.trim())) {
      const source = assignments(p, text.trim(), at).pop();
      if (source) return inObject(source.value, source.at);
    }
    return undefined;
  };
  for (const arg of call.args) {
    const keyword = p.source.slice(...arg).match(/^(?:data|amount)\s*=\s*/);
    if (keyword?.[0].startsWith('amount')) return { span: [arg[0] + keyword[0].length, arg[1]] };
    const found = inObject(keyword ? [arg[0] + keyword[0].length, arg[1]] : arg, call.at);
    if (found) return found;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Signature checks
// ---------------------------------------------------------------------------

export type CheckKind = 'hmac' | 'sdk';

export interface SignatureCheck {
  kind: CheckKind;
  call: Call;
  body?: Span;
  secret?: Span;
  /** The SDK raises on mismatch, so no comparison is needed. */
  raises: boolean;
  sdkName?: string;
}

const CHECK = /(?<![\w$])(?:crypto\s*\.\s*)?(createHmac)\s*\(|(?<![\w$])hmac\s*\.\s*(new)\s*\(|(validateWebhookSignature|validatePaymentVerification|verify_webhook_signature|verify_payment_signature)\s*\(/g;

export function signatureChecks(p: Program, route: Route): SignatureCheck[] {
  return findIn(p, route, CHECK, 'bare')
    .filter((m) => !/\b(function|def)\s+$/.test(p.bare.slice(Math.max(0, m.index - 10), m.index)))
    .map((m): SignatureCheck => {
      const call = callAt(p, m.index, m[1] ?? m[2] ?? m[3]);
      if (m[1]) {
        const rest = p.bare.slice(call.end);
        const update = rest.match(/^\s*\.\s*update\s*\(/);
        let body: Span | undefined;
        if (update) body = callAt(p, call.end, 'update').args[0];
        else {
          // const h = crypto.createHmac(...); h.update(body)
          const later = p.bare.slice(call.end, call.end + 300).match(/\.\s*update\s*\(/);
          if (later) body = callAt(p, call.end + later.index!, 'update').args[0];
        }
        return { kind: 'hmac', call, secret: call.args[1], body, raises: false };
      }
      if (m[2]) {
        const named = (name: string) => {
          const arg = call.args.find(([a, b]) => new RegExp(`^${name}\\s*=`).test(p.bare.slice(a, b)));
          return arg && ([p.bare.indexOf('=', arg[0]) + 1, arg[1]] as Span);
        };
        return { kind: 'hmac', call, secret: named('key') ?? call.args[0], body: named('msg') ?? call.args[1], raises: false };
      }
      const sdkName = m[3];
      const raises = p.language === 'python';
      if (/payment/i.test(sdkName)) return { kind: 'sdk', call, body: call.args[0], secret: call.args[2], raises, sdkName };
      return { kind: 'sdk', call, body: call.args[0], secret: call.args[2], raises, sdkName };
    });
}

/** Does a failed check actually stop the request? */
export function isEnforced(p: Program, route: Route, check: SignatureCheck): boolean {
  if (check.raises) return !swallowed(p, check.call.at);
  if (check.kind === 'sdk') return resultEnforced(p, route, [check.call.at, check.call.end], 0);
  return comparisons(p, route).some((c) => resultEnforced(p, route, c.span, 0));
}

function swallowed(p: Program, at: number): boolean {
  const scope = scopeOf(p, at);
  const text = p.bare.slice(at, scope[1]);
  const except = text.match(/^([ \t]*)except\b[^\n]*:/m);
  if (!except) return false;
  const start = at + except.index!;
  // Only counts if the call sits inside the try block of that except.
  const indent = except[1].length;
  const tryRe = new RegExp(`^[ \\t]{${indent}}try\\s*:`, 'gm');
  if (![...p.bare.slice(scope[0], at).matchAll(tryRe)].length) return false;
  const block = p.bare.slice(start, pythonBlockEnd(p.bare, start + except[0].length - 1, indent));
  return !/\b(return|raise|abort)\b/.test(block);
}

function statementStart(p: Program, at: number): number {
  let i = at - 1;
  let open = 0;
  for (; i >= 0; i--) {
    const c = p.bare[i];
    if (c === ')' || c === ']') open++;
    else if (c === '(' || c === '[') open--;
    else if (p.language === 'node' && open <= 0 && (c === ';' || c === '{' || c === '}')) break;
    else if (c === '\n' && open <= 0) {
      const before = p.bare.slice(Math.max(0, i - 80), i).trimEnd();
      if (!/([(,[&|=+?]|\b(and|or|not|return))$/.test(before)) break;
    }
  }
  return i + 1;
}

function resultEnforced(p: Program, route: Route, span: Span, depth: number): boolean {
  if (depth > 5) return false;
  const start = statementStart(p, span[0]);
  const lead = p.bare.slice(start, span[0]);
  const owner = enclosing(p, span[0]);

  const ifMatch = lead.match(/\b(if|elif)\b/);
  if (ifMatch) return branchStops(p, start + ifMatch.index!, span);
  if (/^\s*assert\b/.test(lead)) return true;

  const viaCallers = () => {
    if (!owner) return false;
    const re = new RegExp(`(?<![\\w$.])${escapeRe(owner.name)}\\s*\\(`, 'g');
    return findIn(p, route, re, 'bare')
      .filter((m) => m.index < owner.span[0] || m.index >= owner.span[1])
      .some((m) => {
        const c = callAt(p, m.index, owner.name);
        return resultEnforced(p, route, [c.at, c.end], depth + 1);
      });
  };
  if (/\breturn\b/.test(lead)) return viaCallers();
  if (owner && p.language === 'node' && p.bare[owner.body[0]] !== '{' && span[0] >= owner.body[0]) return viaCallers();

  const variable = lead.match(/([\w$]+)\s*=\s*[^=]*$/)?.[1];
  if (!variable) return false;
  const scope = scopeOf(p, span[0]);
  const re = new RegExp(`(?<![\\w$.])${escapeRe(variable)}\\b`, 'g');
  return [...p.bare.slice(span[1], scope[1]).matchAll(re)].some((m) => {
    const at = span[1] + m.index;
    return resultEnforced(p, route, [at, at + variable.length], depth + 1);
  });
}

/** A negative check must leave the handler; a positive check guards its block. */
function branchStops(p: Program, ifAt: number, span: Span): boolean {
  let conditionEnd: number;
  let block: string;
  if (p.language === 'node') {
    const open = p.bare.indexOf('(', ifAt);
    conditionEnd = matchBracket(p.bare, open);
    let s = conditionEnd + 1;
    while (/\s/.test(p.bare[s] ?? '')) s++;
    const e = p.bare[s] === '{' ? matchBracket(p.bare, s) : statementEnd(p.bare, s, 'node');
    block = p.bare.slice(s, e + 1);
  } else {
    let depth = 0;
    conditionEnd = ifAt;
    for (; conditionEnd < p.bare.length; conditionEnd++) {
      const c = p.bare[conditionEnd];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      else if (c === ':' && depth === 0) break;
    }
    const lineStart = p.bare.lastIndexOf('\n', ifAt) + 1;
    block = p.bare.slice(conditionEnd, pythonBlockEnd(p.bare, conditionEnd, ifAt - lineStart));
  }
  const before = p.bare.slice(ifAt, span[0]);
  const negative = /(!|\bnot\s*)\s*\(?\s*(await\s+)?([\w$]+\.)*$/.test(before) || /!==?/.test(p.bare.slice(...span)) || /^\s*(===?\s*false|is\s+False)/.test(p.bare.slice(span[1], conditionEnd));
  return negative ? /\b(return|throw|raise|abort)\b/.test(block) : true;
}

export interface Comparison {
  span: Span;
  kind: 'plain' | 'timingSafeEqual' | 'compare_digest';
}

const SIGNATURE_NAME = /sig(nature)?|digest|hmac|expected|generated|computed|calculated/i;

export function comparisons(p: Program, route: Route): Comparison[] {
  const out: Comparison[] = [];
  for (const m of findIn(p, route, /(?:crypto\s*\.\s*)?timingSafeEqual\s*\(/g, 'bare')) {
    out.push({ kind: 'timingSafeEqual', span: [m.index, callAt(p, m.index, 'timingSafeEqual').end] });
  }
  for (const m of findIn(p, route, /(?:hmac\s*\.\s*|secrets\s*\.\s*)?compare_digest\s*\(/g, 'bare')) {
    out.push({ kind: 'compare_digest', span: [m.index, callAt(p, m.index, 'compare_digest').end] });
  }
  const operand = String.raw`[\w$.]+(?:\[[^\]\n]*\]|\([^()\n]*\))*(?:\.\w+(?:\([^()\n]*\))?)*`;
  for (const m of findIn(p, route, new RegExp(`(${operand})\\s*(===|!==|==|!=)\\s*(${operand}|['"])`, 'g'), 'bare')) {
    const [left, right] = [m[1], m[3]];
    if (/\.length$/.test(left) || /\.length$/.test(right) || /^typeof$/.test(left)) continue;
    if (/^['"]|^(null|undefined|None|true|false|True|False|\d+)$/.test(right)) continue;
    if (SIGNATURE_NAME.test(p.source.slice(m.index, m.index + m[0].length))) out.push({ kind: 'plain', span: [m.index, m.index + m[0].length] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Webhook body and secret tracing
// ---------------------------------------------------------------------------

export interface TracedBody {
  origin: BodyOrigin;
  /** The expression that decided the origin. */
  span?: Span;
}

export function bodyOrigin(p: Program, span: Span | undefined, route: Route, depth = 0): TracedBody {
  if (!span || depth > 8) return { origin: 'unknown', span };
  const is = (origin: BodyOrigin): TracedBody => ({ origin, span });
  const text = textOf(p, span).trim();
  if (/JSON\.stringify\s*\(|json\.dumps\s*\(|request\.(json\b|get_json\s*\()|request\.form\b/.test(text)) return is('parsed');
  if (/request\.(get_data\s*\(|data\b)|request\.body\s*\(/.test(text)) return is('raw');
  const core = text
    .replace(/^await\s+/, '')
    .replace(/^(?:Buffer\.from|String|bytes|str)\(\s*(.*?)(?:,.*)?\)$/s, '$1')
    .replace(/\.(toString|decode|encode)\(.*\)$/s, '')
    .trim();

  if (/^req(uest)?\.body$/.test(core) && p.language === 'node') {
    const globalRaw = /\buse\s*\([^;]*\b(express|bodyParser)\.raw\s*\(/.test(p.bare);
    if (route.rawBodyParser || globalRaw) return is(globalJsonBefore(p, route) ? 'unknown' : 'raw');
    return is(/\buse\s*\(\s*(express|bodyParser)\.json\s*\(/.test(p.bare) ? 'parsed' : 'unknown');
  }
  if (/^req(uest)?\.rawBody$/.test(core)) return is(/verify\s*:[\s\S]{0,200}rawBody\s*=/.test(p.bare) ? 'raw' : 'unknown');

  const name = core.match(/^[\w$]+$/)?.[0];
  if (!name) return is('unknown');
  const last = assignments(p, name, span[0]).pop();
  if (last) {
    if (/json\.loads|JSON\.parse/.test(p.bare.slice(...last.value))) return { origin: 'parsed', span: last.value };
    return bodyOrigin(p, last.value, route, depth + 1);
  }
  const fn = enclosing(p, span[0]);
  if (fn?.params.includes(name)) {
    const found = callerArgs(p, route, fn, name).map((a) => bodyOrigin(p, a, route, depth + 1));
    return found.find((f) => f.origin === 'parsed') ?? found.find((f) => f.origin === 'unknown') ?? found[0] ?? is('unknown');
  }
  return is('unknown');
}

/** Express runs parsers in order: a global json() consumes the body before raw(). */
export function globalJsonBefore(p: Program, route: Route): boolean {
  const m = p.bare.match(/\buse\s*\(\s*(express|bodyParser)\.json\s*\(/);
  return !!m && m.index! < route.at;
}

export interface Origin {
  kind: 'env' | 'literal' | 'dynamic' | 'missing';
  /** Environment variable name, when visible. */
  name?: string;
  span?: Span;
}

const ENV = /process\.env\.(\w+)|process\.env\[\s*['"](\w+)['"]\s*\]|os\.environ\[\s*['"](\w+)['"]\s*\]|os\.environ\.get\(\s*['"](\w+)['"]|os\.getenv\(\s*['"](\w+)['"]/;

export function secretOrigin(p: Program, span: Span | undefined, route?: Route, depth = 0): Origin {
  if (!span || span[1] <= span[0]) return { kind: 'missing' };
  if (depth > 8) return { kind: 'dynamic', span };
  const text = textOf(p, span).trim().replace(/^await\s+/, '');

  const env = text.match(ENV);
  if (env) {
    const fallback = p.strings.find((s) => s.start >= span[0] && s.end <= span[1] && s.value.length > 0 && !env[0].includes(s.value));
    if (fallback) return { kind: 'literal', span: [fallback.start, fallback.end] };
    return { kind: 'env', name: env.slice(1).find(Boolean), span };
  }
  const core = text
    .replace(/^(?:Buffer\.from|String|bytes|str)\(\s*([\s\S]*?)(?:,\s*['"][\w-]+['"])?\)$/, '$1')
    .replace(/\.(encode|toString|strip|trim)\([^()]*\)$/, '')
    .trim();
  if (/^[bru]?(['"`]).*\1$/s.test(core)) return { kind: 'literal', span };

  const name = core.match(/^[\w$]+$/)?.[0];
  if (name) {
    const last = assignments(p, name, span[0]).pop();
    if (last) return secretOrigin(p, last.value, route, depth + 1);
    const from = destructuredFrom(p, name, span[0]);
    if (from && /^process\.env$/.test(textOf(p, from).trim())) return { kind: 'env', name, span };
    const fn = enclosing(p, span[0]);
    if (fn?.params.includes(name)) {
      const found = callerArgs(p, route, fn, name).map((a) => secretOrigin(p, a, route, depth + 1));
      if (found.length) return found.find((f) => f.kind === 'literal') ?? found.find((f) => f.kind !== 'env') ?? found[0];
    }
    return { kind: 'dynamic', span };
  }
  // settings.webhookSecret with `const settings = { webhookSecret: ... }` in view
  const member = core.match(/^([\w$]+)(?:\.([\w$]+)|\[\s*['"]([\w$]+)['"]\s*\])$/);
  if (member) {
    const object = assignments(p, member[1], span[0]).pop();
    const key = member[2] ?? member[3];
    if (object && /^\s*\{/.test(p.bare.slice(...object.value))) {
      const open = p.bare.indexOf('{', object.value[0]);
      for (const [a, b] of splitArgs(p.bare, open + 1, matchBracket(p.bare, open))) {
        const m = p.source.slice(a, b).match(/^['"]?([\w$]+)['"]?\s*:\s*/);
        if (m?.[1] === key) return secretOrigin(p, [a + m[0].length, b], route, depth + 1);
      }
    }
  }
  return { kind: 'dynamic', span };
}

/** Is the first signed field (the order ID) taken from the request? */
export function orderIdOrigin(p: Program, check: SignatureCheck, route: Route): AmountOrigin {
  let span = check.body;
  if (!span) return 'unknown';
  const resolveName = (s: Span, depth: number): Span => {
    const name = textOf(p, s).trim().replace(/\.encode\([^()]*\)$/, '').match(/^[\w$]+$/)?.[0];
    if (!name || depth > 5) return s;
    const last = assignments(p, name, s[0]).pop();
    if (last) return resolveName(last.value, depth + 1);
    const fn = enclosing(p, s[0]);
    const arg = fn?.params.includes(name) ? callerArgs(p, route, fn, name)[0] : undefined;
    return arg ? resolveName(arg, depth + 1) : s;
  };
  span = resolveName(span, 0);
  if (/payment/i.test(check.sdkName ?? '')) {
    const text = textOf(p, span);
    if (REQUEST_DATA.test(text) || /\*\*\s*request\./.test(text)) return 'client';
    const m = text.match(/['"]?(?:razorpay_)?order_id['"]?\s*(?::\s*)?/);
    const open = p.bare.indexOf('{', span[0]);
    if (!m || open === -1) return amountOrigin(p, span, route);
    for (const [a, b] of splitArgs(p.bare, open + 1, matchBracket(p.bare, open))) {
      const key = p.source.slice(a, b).match(/^['"]?(?:razorpay_)?order_id['"]?\s*(?::\s*|$)/);
      if (key) return amountOrigin(p, key[0].includes(':') ? [a + key[0].length, b] : [a, b], route);
    }
    return 'unknown';
  }
  const text = textOf(p, span);
  const joined = text.match(/^\s*\[/) ? p.bare.indexOf('[', span[0]) : -1;
  if (joined !== -1) return amountOrigin(p, splitArgs(p.bare, joined + 1, matchBracket(p.bare, joined))[0], route);
  const formatted = p.bare.slice(...span).match(/\.format\s*\(/);
  if (formatted) return amountOrigin(p, callAt(p, span[0] + formatted.index!, 'format').args[0], route);
  // Keep to the part before the `|` separator.
  const pipe = text.indexOf('|');
  const first: Span = pipe === -1 ? span : [span[0], span[0] + pipe];
  const list = chains(p, first).filter(([a, b]) => !/^[fFbB]$/.test(p.bare.slice(a, b)));
  return list.length ? chainOrigin(p, list[0], route, 0) : 'unknown';
}
