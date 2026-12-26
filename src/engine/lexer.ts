import type { Language } from './types';

export interface StringLiteral {
  /** Index of the opening quote. */
  start: number;
  /** Index just past the closing quote. */
  end: number;
  value: string;
}

export interface LexedSource {
  source: string;
  /** Comments and docstrings blanked out. Same length as the source. */
  code: string;
  /** Comments, docstrings and string contents blanked out. Same length as the source. */
  bare: string;
  strings: StringLiteral[];
}

/**
 * Small tokenizer that separates code from comments, docstrings and strings.
 * Every view keeps the original length, so an index in one view is valid in all
 * of them and line numbers stay exact.
 */
export function lex(source: string, language: Language): LexedSource {
  const code = source.split('');
  const bare = source.split('');
  const strings: StringLiteral[] = [];
  const n = source.length;

  const wipe = (target: string[], from: number, to: number) => {
    for (let k = from; k < to; k++) if (target[k] !== '\n') target[k] = ' ';
  };

  let i = 0;
  while (i < n) {
    const ch = source[i];
    const two = source.slice(i, i + 2);

    if (language === 'python' ? ch === '#' : two === '//') {
      let end = source.indexOf('\n', i);
      if (end === -1) end = n;
      wipe(code, i, end);
      wipe(bare, i, end);
      i = end;
      continue;
    }

    if (language === 'node' && two === '/*') {
      let end = source.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
      wipe(code, i, end);
      wipe(bare, i, end);
      i = end;
      continue;
    }

    if (language === 'node' && ch === '/' && startsRegex(source, i)) {
      const end = regexEnd(source, i);
      wipe(bare, i + 1, end - 1);
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'" || (ch === '`' && language === 'node')) {
      const triple = language === 'python' && source.slice(i, i + 3) === ch.repeat(3);
      const quote = triple ? ch.repeat(3) : ch;
      const end = stringEnd(source, i, quote);
      const inner = source.slice(i + quote.length, Math.max(i + quote.length, end - quote.length));

      if (language === 'python' && isDocstring(source, i)) {
        wipe(code, i, end);
        wipe(bare, i, end);
      } else {
        strings.push({ start: i, end, value: inner });
        wipe(bare, i + quote.length, end - quote.length);
        const interpolates = ch === '`' || (language === 'python' && /[fF]/.test(source[i - 1] ?? ''));
        if (interpolates) restoreInterpolations(source, bare, i + quote.length, end - quote.length, ch === '`');
      }
      i = end;
      continue;
    }
    i++;
  }

  return { source, code: code.join(''), bare: bare.join(''), strings };
}

function stringEnd(source: string, start: number, quote: string): number {
  let i = start + quote.length;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source.startsWith(quote, i)) return i + quote.length;
    // An unterminated single-line string ends at the newline.
    if (source[i] === '\n' && quote.length === 1 && quote !== '`') return i;
    i++;
  }
  return source.length;
}

/** Code inside ${...} or {...} is real code, so it stays visible to the rules. */
function restoreInterpolations(source: string, bare: string[], from: number, to: number, js: boolean) {
  const re = js ? /\$\{([^{}]*)\}/g : /\{([^{}]*)\}/g;
  const inner = source.slice(from, to);
  for (const m of inner.matchAll(re)) {
    const offset = from + m.index + (js ? 2 : 1);
    for (let k = 0; k < m[1].length; k++) bare[offset + k] = source[offset + k];
  }
}

/** A Python string that begins a statement is a docstring or a no-op example. */
function isDocstring(source: string, start: number): boolean {
  let k = start - 1;
  while (k >= 0 && /[rRbBuU]/.test(source[k])) k--;
  while (k >= 0 && (source[k] === ' ' || source[k] === '\t')) k--;
  if (k >= 0 && source[k] !== '\n') return false;
  const before = source.slice(0, Math.max(k, 0)).replace(/#[^\n]*$/gm, '').trimEnd();
  return !/[=(,[{+\\]$/.test(before) && !insideOpenBracket(before);
}

function insideOpenBracket(text: string): boolean {
  const stripped = text.replace(/("""|''')[\s\S]*?\1/g, '').replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '');
  let depth = 0;
  for (const c of stripped) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return depth > 0;
}

function startsRegex(source: string, i: number): boolean {
  if (source[i + 1] === '/' || source[i + 1] === '*') return false;
  const before = source.slice(Math.max(0, i - 20), i).trimEnd();
  return before === '' || /[(,=:[!&|?{};]$/.test(before) || /\breturn$/.test(before);
}

function regexEnd(source: string, start: number): number {
  let inClass = false;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') i++;
    else if (c === '\n') return i;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i + 1;
  }
  return source.length;
}

export const lineAt = (source: string, index: number) => source.slice(0, index).split('\n').length;

/** Index of the bracket that closes the one at `open`, or the end of the text. */
export function matchBracket(bare: string, open: number): number {
  let depth = 0;
  for (let i = open; i < bare.length; i++) {
    if ('([{'.includes(bare[i])) depth++;
    else if (')]}'.includes(bare[i]) && --depth === 0) return i;
  }
  return bare.length;
}

/** Splits [from, to) on top-level commas and returns the trimmed ranges. */
export function splitArgs(bare: string, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let depth = 0;
  let start = from;
  for (let i = from; i <= to; i++) {
    const c = bare[i];
    if (i === to || (c === ',' && depth === 0)) {
      let a = start;
      let b = i;
      while (a < b && /\s/.test(bare[a])) a++;
      while (b > a && /\s/.test(bare[b - 1])) b--;
      if (b > a) out.push([a, b]);
      start = i + 1;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return out;
}

export function detectLanguage(code: string): Language {
  const python = (code.match(/^\s*(def |from \w+ import|import \w+\s*$|@\w+\.(route|post|get)|elif |except\b)|\bNone\b|\bos\.environ|request\.(json|get_data|headers\.get)/gm) ?? []).length;
  const node = (code.match(/\b(const|let|var|function|require\(|async \(|=>|===|process\.env)|[;{]\s*$/gm) ?? []).length;
  return python > node ? 'python' : 'node';
}

