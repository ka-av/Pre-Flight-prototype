import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { lex } from '../engine/lexer';
import type { Language, Severity } from '../engine/types';

const LINE = 18;
const KEYWORDS =
  /\b(const|let|var|function|async|await|return|if|else|try|catch|finally|throw|new|import|from|export|require|def|with|as|not|and|or|is|None|abort|raise|except|elif|for|in|pass|true|false|null|undefined)\b/g;

interface Props {
  code: string;
  language: Language;
  marks: Map<number, Severity>;
  focus?: { line: number; tick: number };
  onChange: (code: string) => void;
}

export function CodeEditor({ code, language, marks, focus, onChange }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const lineCount = code.split('\n').length;
  const tokens = useMemo(() => highlight(code, language), [code, language]);

  useEffect(() => {
    const el = scroller.current;
    if (focus && el) el.scrollTo({ top: Math.max(0, (focus.line - 1) * LINE - el.clientHeight / 3), behavior: 'smooth' });
  }, [focus]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    document.execCommand('insertText', false, language === 'python' ? '    ' : '  ');
  };

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-panel font-mono text-[12px]" style={{ lineHeight: `${LINE}px` }}>
      <div className="flex min-h-full w-max min-w-full py-2">
        <div aria-hidden className="sticky left-0 z-10 w-11 shrink-0 select-none bg-panel text-right text-faint">
          {Array.from({ length: lineCount }, (_, i) => {
            const mark = marks.get(i + 1);
            const tone = mark === 'RED' ? 'text-red' : mark === 'YELLOW' ? 'text-amber' : '';
            return (
              <div key={i} className={`pr-3 ${tone} ${mark ? 'font-semibold' : ''}`}>
                {i + 1}
              </div>
            );
          })}
        </div>
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="absolute inset-0">
            {[...marks].map(([line, severity]) => (
              <div
                key={line}
                className={`absolute inset-x-0 ${severity === 'RED' ? 'bg-red/15' : 'bg-amber/12'}`}
                style={{ top: (line - 1) * LINE, height: LINE }}
              />
            ))}
          </div>
          <pre aria-hidden className="relative whitespace-pre pr-6">
            {tokens.map((t, i) => (t.kind ? <span key={i} className={`tok-${t.kind}`}>{t.text}</span> : t.text))}
            {'\n'}
          </pre>
          <textarea
            aria-label="Code to scan"
            value={code}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            wrap="off"
            className="absolute inset-0 size-full resize-none overflow-hidden whitespace-pre bg-transparent text-transparent caret-ink outline-none selection:bg-brand/35 selection:text-transparent"
          />
        </div>
      </div>
    </div>
  );
}

function highlight(code: string, language: Language): Array<{ text: string; kind?: 'comment' | 'string' | 'keyword' }> {
  const lexed = lex(code, language);
  const out: ReturnType<typeof highlight> = [];
  const plain = (from: number, to: number) => {
    let at = from;
    // A character that the lexer blanked is a comment or docstring.
    while (at < to) {
      const isComment = lexed.code[at] !== code[at];
      let end = at + 1;
      while (end < to && (lexed.code[end] !== code[end]) === isComment) end++;
      const text = code.slice(at, end);
      if (isComment) out.push({ text, kind: 'comment' });
      else {
        let last = 0;
        for (const m of text.matchAll(KEYWORDS)) {
          out.push({ text: text.slice(last, m.index) }, { text: m[0], kind: 'keyword' });
          last = m.index + m[0].length;
        }
        out.push({ text: text.slice(last) });
      }
      at = end;
    }
  };
  let at = 0;
  for (const s of lexed.strings) {
    plain(at, s.start);
    out.push({ text: code.slice(s.start, s.end), kind: 'string' });
    at = s.end;
  }
  plain(at, code.length);
  return out;
}
