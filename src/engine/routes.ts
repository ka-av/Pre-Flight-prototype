import { lex, matchBracket, splitArgs, type LexedSource } from './lexer';
import type { Language } from './types';

export type RouteRole = 'webhook' | 'callback' | 'order' | 'other';
export type Span = [number, number];

export interface FunctionDef {
  name: string;
  params: string[];
  /** Whole definition, signature included. */
  span: Span;
  body: Span;
}

export interface Route {
  path: string;
  role: RouteRole;
  /** Index where the route is declared; used for line numbers. */
  at: number;
  /** Declaration plus handler. */
  span: Span;
  /** Handler body followed by every local function it reaches. */
  reach: Span[];
  /** Middleware or decorators that are not defined in the snippet. */
  opaqueGuards: string[];
  /** Local middleware functions on this route. */
  rawBodyParser: boolean;
}

export interface Program extends LexedSource {
  language: Language;
  functions: FunctionDef[];
  routes: Route[];
  /** The snippet creates its own app, so its global middleware is visible. */
  selfContained: boolean;
  /** Names imported from packages this tool knows about. */
  knownImports: Set<string>;
  opaqueGlobals: string[];
}

const KNOWN_PACKAGES =
  /^(node:)?(express|crypto|razorpay|body-parser|cors|helmet|morgan|dotenv|http|https|fs|path|util|pg|mysql2?|mongodb|mongoose|redis|ioredis|flask|hmac|hashlib|json|os|logging|psycopg2?|sqlite3|sqlalchemy|functools|decimal|datetime|uuid|typing|time|decouple)([./].*)?$/;

const JS_NOT_CALLS = new Set(
  'if for while switch catch return function async await typeof new require import super constructor String Number Boolean BigInt Date Error Buffer Array Object Promise JSON Math parseInt parseFloat isNaN setTimeout setImmediate fetch console next cb callback resolve reject Set Map express Razorpay'.split(' '),
);
const PY_NOT_CALLS = new Set(
  'if elif while for return not and or in is lambda with assert except raise yield await def class print str int float bool bytes dict list tuple set len range round abs min max sum sorted any all isinstance getattr hasattr open super Exception ValueError KeyError Flask jsonify abort Response make_response Decimal type format enumerate zip map filter'.split(' '),
);

/** Conventional names for opening a database connection. */
const OPENS_DB = /^(connect|get_?(db|conn(ection)?|session|cursor)|session_?scope|SessionLocal)$/i;

/** Methods that are plain data access, HTTP, logging or language helpers. */
const KNOWN_METHOD =
  /^(query|execute|executemany|commit|rollback|connect|cursor|release|close|end|begin|transaction|find\w*|get\w*|fetch\w*|select\w*|insert\w*|update\w*|upsert|create|save|set\w*|exists|has|add|delete|del|expire|first|one|one_or_none|scalar\w*|filter\w*|where|all|values|on_conflict_do_nothing|returning|limit|order_by|with_for_update|refresh|flush|info|warn|warning|error|exception|debug|log|send\w*|status|json|header|type|end|redirect|render|write|to\w+|as\w+|encode|decode|digest|hexdigest|compare_digest|timingSafeEqual|createHmac|new|from|concat|alloc|byteLength|parse|stringify|loads|dumps|push|pop|map|reduce|forEach|some|every|includes|indexOf|startsWith|endsWith|startswith|endswith|slice|split|join|replace|trim|strip|lower|upper|format|keys|items|entries|isInteger|round|floor|ceil|abs|max|min|now|today|utcnow|then|catch|finally|on|raw|text|urlencoded|use|post|put|listen|run|route|headers|is\w+|verify_payment_signature|verify_webhook_signature|verify_payment_link_signature|validateWebhookSignature|validatePaymentVerification|Client|hmac|sha256|getenv|config|randomUUID|uuid4)$/;

export function buildProgram(source: string, language: Language): Program {
  const lexed = lex(source, language);
  const functions = findFunctions(lexed, language);
  const program: Program = {
    ...lexed,
    language,
    functions,
    routes: [],
    selfContained: language === 'node' ? /\bexpress\s*\(\s*\)/.test(lexed.bare) : /\bFlask\s*\(/.test(lexed.bare),
    knownImports: findKnownImports(lexed, language),
    opaqueGlobals: [],
  };
  program.opaqueGlobals = findOpaqueGlobals(program);
  program.routes = findRoutes(program);
  return program;
}

function findKnownImports({ code }: LexedSource, language: Language): Set<string> {
  const known = new Set<string>();
  const addAll = (list: string) =>
    list
      .replace(/[{}()]/g, '')
      .split(',')
      .forEach((part) => {
        const name = part.trim().split(/\s+as\s+|\s*:\s*/).pop()?.trim();
        if (name) known.add(name);
      });
  if (language === 'node') {
    for (const m of code.matchAll(/(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g))
      if (KNOWN_PACKAGES.test(m[2])) addAll(m[1]);
    for (const m of code.matchAll(/import\s+([^'"]+?)\s+from\s+['"]([^'"]+)['"]/g))
      if (KNOWN_PACKAGES.test(m[2])) addAll(m[1].replace(/\*\s+as\s+/, ''));
  } else {
    for (const m of code.matchAll(/^[ \t]*from\s+([\w.]+)\s+import\s+(\([^)]*\)|[^\n]+)/gm))
      if (KNOWN_PACKAGES.test(m[1])) addAll(m[2]);
    for (const m of code.matchAll(/^[ \t]*import\s+([^\n]+)/gm))
      m[1].split(',').forEach((p) => KNOWN_PACKAGES.test(p.trim().split(/\s/)[0]) && addAll(p));
  }
  return known;
}

function findFunctions(lexed: LexedSource, language: Language): FunctionDef[] {
  const { bare, source } = lexed;
  const out: FunctionDef[] = [];
  const params = (open: number, close: number) =>
    splitArgs(bare, open + 1, close).map(([a, b]) => source.slice(a, b).split(/[=:]/)[0].trim());

  if (language === 'python') {
    for (const m of bare.matchAll(/^([ \t]*)(?:async[ \t]+)?def[ \t]+(\w+)[ \t]*\(/gm)) {
      const open = m.index + m[0].length - 1;
      const close = matchBracket(bare, open);
      const colon = bare.indexOf(':', close);
      const end = pythonBlockEnd(bare, colon, m[1].length);
      out.push({ name: m[2], params: params(open, close), span: [m.index, end], body: [colon + 1, end] });
    }
    return out;
  }

  for (const m of bare.matchAll(/\bfunction\s+([\w$]+)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(bare, open);
    const brace = bare.indexOf('{', close);
    if (brace === -1) continue;
    const end = matchBracket(bare, brace) + 1;
    out.push({ name: m[1], params: params(open, close), span: [m.index, end], body: [brace, end] });
  }
  for (const m of bare.matchAll(/(?:\b(?:const|let|var)\s+|\bexports\.)([\w$]+)\s*=\s*(?:async\s+)?(?:function\s*)?(\(|[\w$]+\s*=>)/g)) {
    let open = -1;
    let close: number;
    let names: string[];
    if (m[2] === '(') {
      open = m.index + m[0].length - 1;
      close = matchBracket(bare, open);
      names = params(open, close);
      if (!/^\)\s*(=>|\{)/.test(bare.slice(close, close + 20))) continue;
    } else {
      close = m.index + m[0].length - 2;
      names = [m[2].replace(/\s*=>/, '')];
    }
    const arrow = bare.slice(close, close + 20).search(/=>/);
    let bodyStart = arrow === -1 ? bare.indexOf('{', close) : close + arrow + 2;
    while (/\s/.test(bare[bodyStart] ?? '')) bodyStart++;
    const end = bare[bodyStart] === '{' ? matchBracket(bare, bodyStart) + 1 : statementEnd(bare, bodyStart, 'node');
    out.push({ name: m[1], params: names, span: [m.index, end], body: [bodyStart, end] });
  }
  return out;
}

export function pythonBlockEnd(bare: string, colon: number, indent: number): number {
  let pos = bare.indexOf('\n', colon);
  if (pos === -1) return bare.length;
  // One-line block: `if x: return`
  if (bare.slice(colon + 1, pos).trim()) return pos;
  let end = pos;
  while (pos < bare.length) {
    const next = bare.indexOf('\n', pos + 1);
    const stop = next === -1 ? bare.length : next;
    const line = bare.slice(pos + 1, stop);
    if (line.trim()) {
      if (line.length - line.trimStart().length <= indent) break;
      end = stop;
    }
    pos = stop;
  }
  return end;
}

/** End of the statement that starts at or contains `from`. */
export function statementEnd(bare: string, from: number, language: Language): number {
  let depth = 0;
  for (let i = from; i < bare.length; i++) {
    const c = bare[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) return i;
      depth--;
    } else if (depth === 0 && c === ';' && language === 'node') return i;
    else if (depth === 0 && c === '\n') {
      if (language === 'python') return i;
      const before = bare.slice(from, i).trimEnd();
      const after = bare.slice(i).trimStart();
      if (!/([=+\-*/&|?:,(]|=>)$/.test(before) && !/^[.?:+\-*/&|]/.test(after)) return i;
    }
  }
  return bare.length;
}

function findOpaqueGlobals(p: Program): string[] {
  const out: string[] = [];
  if (p.language === 'node') {
    for (const m of p.bare.matchAll(/\b(?:app|router)\.use\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      out.push(...opaqueNames(p, splitArgs(p.bare, open + 1, matchBracket(p.bare, open))));
    }
  } else {
    for (const m of p.bare.matchAll(/\bbefore_request\s*\(\s*(\w+)\s*\)/g)) if (!isLocal(p, m[1])) out.push(m[1]);
  }
  return out;
}

const isLocal = (p: Program, name: string) => p.functions.some((f) => f.name === name);

/** Names passed as middleware whose implementation is not in the snippet. */
function opaqueNames(p: Program, args: Span[]): string[] {
  const out: string[] = [];
  for (const [a, b] of args) {
    const text = p.bare.slice(a, b);
    if (/^['"`]/.test(text) || /=>|^\s*(async\s+)?function\b/.test(text)) continue;
    const root = text.match(/^\[?\s*([\w$]+)/)?.[1];
    if (!root || isLocal(p, root) || p.knownImports.has(root) || root === 'express' || root === 'bodyParser') continue;
    out.push(p.source.slice(a, b).split('(')[0].trim());
  }
  return out;
}

function findRoutes(p: Program): Route[] {
  const routes: Route[] = [];
  const claimed: Span[] = [];
  const push = (path: string, at: number, span: Span, bodies: Span[], opaqueGuards: string[], declaration: string) => {
    const reach = reachable(p, bodies);
    claimed.push(...bodies);
    routes.push({
      path,
      at,
      span,
      reach,
      role: classify(p, path, reach),
      opaqueGuards,
      rawBodyParser: /\b(express|bodyParser)\.raw\s*\(|(^|[,\s(])raw\s*\(/.test(declaration),
    });
  };

  if (p.language === 'node') {
    for (const m of p.bare.matchAll(/\b(?:app|router|server|api|fastify|\w*[rR]outer)\.(post|get|put|all|patch)\s*\(\s*(?=['"`])/g)) {
      const open = p.bare.indexOf('(', m.index);
      const close = matchBracket(p.bare, open);
      const args = splitArgs(p.bare, open + 1, close);
      if (args.length < 2) continue;
      const path = p.source.slice(args[0][0] + 1, args[0][1] - 1);
      const bodies: Span[] = [];
      for (const [a, b] of args.slice(1)) {
        const text = p.bare.slice(a, b);
        if (/=>|\bfunction\b/.test(text)) bodies.push([a, b]);
        else {
          const local = p.functions.find((f) => f.name === text.trim());
          if (local) bodies.push(local.span);
        }
      }
      const guards = opaqueNames(p, args.slice(1));
      const middle = p.bare.slice(args[1][0], args[args.length - 1][0]);
      push(path, m.index, [m.index, close + 1], bodies, guards, middle);
    }
  } else {
    for (const f of p.functions) {
      const decorators = decoratorsAbove(p, f.span[0]);
      const route = decorators.find((d) => /^@\w+\.(route|post|get|put)\b/.test(d.text));
      if (!route) continue;
      const path = route.text.match(/['"]([^'"]*)['"]/)?.[1] ?? f.name;
      const guards = decorators
        .filter((d) => d !== route)
        .map((d) => d.text.slice(1).split('(')[0])
        .filter((name) => !isLocal(p, name) && !/^\w+\.(route|post|get|put)$/.test(name) && name !== 'csrf.exempt');
      const local = decorators.flatMap((d) => p.functions.filter((g) => g.name === d.text.slice(1).split('(')[0]).map((g) => g.span));
      push(path, route.at, [route.at, f.span[1]], [f.span, ...local], guards, '');
    }
  }

  // Handlers exported or shown without their route declaration.
  for (const f of p.functions) {
    if (claimed.some(([a, b]) => f.span[0] >= a && f.span[1] <= b)) continue;
    const looksLikeHandler = /^(req|request|event)$/.test(f.params[0] ?? '') && (f.params.length > 1 || p.language === 'python');
    if (looksLikeHandler || (/webhook/i.test(f.name) && !/(verify|valid|check|signature)/i.test(f.name))) {
      push(f.name, f.span[0], f.span, [f.span], [`the route that mounts ${f.name}`], '');
    }
  }
  return routes;
}

function decoratorsAbove(p: Program, start: number): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  let end = start;
  while (end > 0) {
    const lineStart = p.code.lastIndexOf('\n', end - 2) + 1;
    const text = p.code.slice(lineStart, end).trim();
    if (!text.startsWith('@')) break;
    out.unshift({ text, at: lineStart });
    end = lineStart;
  }
  return out;
}

function reachable(p: Program, bodies: Span[]): Span[] {
  const reach = [...bodies];
  const seen = new Set<string>();
  for (let i = 0; i < reach.length; i++) {
    const text = p.bare.slice(...reach[i]);
    for (const f of p.functions) {
      if (seen.has(f.name) || reach.some(([a, b]) => f.span[0] >= a && f.span[1] <= b)) continue;
      if (new RegExp(`(?<![\\w$.])${escapeRe(f.name)}\\b`).test(text)) {
        seen.add(f.name);
        reach.push(f.span);
      }
    }
  }
  return reach;
}

function classify(p: Program, path: string, reach: Span[]): RouteRole {
  const text = reach.map(([a, b]) => p.code.slice(a, b)).join('\n');
  if (/webhook|razorpay[-_/]?events?/i.test(path) || /x-razorpay-(signature|event-id)/i.test(text) || /['"](payment\.captured|payment\.authorized|order\.paid)['"]/.test(text))
    return 'webhook';
  if (/razorpay_(payment_id|signature)|verify_payment_signature|validatePaymentVerification/.test(text)) return 'callback';
  if (ORDER_CREATE.test(text)) return 'order';
  if (/verify|callback|success|complete|confirm|return/i.test(path) && FULFIL.test(text)) return 'callback';
  return 'other';
}

export const ORDER_CREATE = /\b(orders?|paymentLinks?|payment_links?)\s*\.\s*create\s*\(/;

/** Code that marks an order paid or hands over goods. */
export const FULFIL =
  /\b(status|payment_status|state)['"]?\s*(=|:|,)\s*['"](paid|fulfilled|confirmed|shipped|completed?)['"]|\b(is_?)?paid['"]?\s*[:=]\s*(true|True|1)\b|(?<!def )(?<!function )(?<![\w$])[\w$]*(fulfil|markPaid|mark_paid|markAsPaid|mark_as_paid|markOrderPaid|mark_order_paid|shipOrder|ship_order|grantAccess|grant_access|creditWallet|credit_wallet|dispatchOrder|dispatch_order|activatePlan|activate_plan)[\w$]*\s*\(/i;

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every match inside a route's reachable code, as absolute indexes. */
export function findIn(p: Program, route: Route, re: RegExp, view: 'code' | 'bare' = 'code'): RegExpExecArray[] {
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  return route.reach.flatMap(([a, b]) =>
    [...p[view].slice(a, b).matchAll(new RegExp(re.source, flags))].map((m) => {
      m.index += a;
      return m as RegExpExecArray;
    }),
  );
}

/** Calls whose implementation is not visible in the snippet. */
export function opaqueCalls(p: Program, route: Route): Array<{ name: string; at: number }> {
  const skip = p.language === 'node' ? JS_NOT_CALLS : PY_NOT_CALLS;
  const params = new Set(p.functions.flatMap((f) => f.params));
  const out: Array<{ name: string; at: number }> = [];
  for (const m of findIn(p, route, /(?<![\w$.])((?:[\w$]+\s*(?:\?\.|\.)\s*)*[\w$]+)\s*\(/g, 'bare')) {
    const before = p.bare.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(function|def|class)\s+$/.test(before)) continue;
    // `session.add(WebhookEvent(...))` builds a database row; it is not hidden logic.
    if (/\.\s*add\(\s*$/.test(before) && /^[A-Z]/.test(m[1])) continue;
    const parts = m[1].split(/\s*\??\.\s*/);
    const name = parts.join('.');
    const last = parts[parts.length - 1];
    if (parts.length === 1) {
      if (skip.has(name) || p.knownImports.has(name) || isLocal(p, name) || params.has(name) || OPENS_DB.test(name) || /^[A-Z]\w*(Error|Exception)$/.test(name)) continue;
    } else if (KNOWN_METHOD.test(last) || p.knownImports.has(parts[0]) || /razorpay|^client$|^rzp$/i.test(parts[0]) && /create|fetch|capture/.test(last)) continue;
    if (!out.some((o) => o.name === name)) out.push({ name, at: m.index });
  }
  return out;
}
