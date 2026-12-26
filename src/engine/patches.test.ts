import { describe, expect, it } from 'vitest';
import { PRESETS } from '../presets';
import { diffLines, foldDiff } from './diff';
import { buildPatch } from './patches';
import type { Language } from './types';
import { scan } from './verdict';

const patchOf = (code: string, language: Language) => buildPatch(scan(code, language));

describe('buildPatch', () => {
  it('uses the reviewed patch for an unedited preset', () => {
    const p = patchOf(PRESETS[0].code.node, 'node')!;
    expect(p.kind).toBe('reviewed');
    expect(scan(p.code, 'node').verdict).toBe('GREEN');
  });
  it('makes only mechanical edits to custom code and lists the rest', () => {
    const edited = PRESETS[1].code.python + '\n# edited';
    const p = patchOf(edited, 'python')!;
    expect(p.kind).toBe('mechanical');
    expect(p.code).toContain('auth=(os.environ["RAZORPAY_KEY_ID"], os.environ["RAZORPAY_KEY_SECRET"])');
    expect(p.code).toContain('body = request.get_data()');
    expect(p.code).toContain('https://shop.example.com');
    expect(p.manual.map((f) => f.rule)).toEqual(['MISSING_SIGNATURE_CHECK']);
    expect(scan(p.code, 'python').verdict).toBe('RED');
  });
  it('fixes a swapped webhook secret', () => {
    const code = PRESETS[3].code.node.replace('process.env.RAZORPAY_WEBHOOK_SECRET', 'process.env.RAZORPAY_KEY_SECRET');
    expect(patchOf(code, 'node')!.code).toBe(PRESETS[3].code.node);
  });
  it('offers nothing when no edit is safe', () => expect(patchOf("app.post('/webhook', guard, (req, res) => run(req));", 'node')).toBeUndefined());
  it('offers nothing for clean code', () => expect(patchOf(PRESETS[3].code.node, 'node')).toBeUndefined());
});

describe('diff', () => {
  it('round-trips both sides', () => {
    const [a, b] = [PRESETS[0].code.node, PRESETS[0].patched!.node];
    const d = diffLines(a, b);
    expect(d.filter((l) => l.kind !== 'add').map((l) => l.text).join('\n')).toBe(a);
    expect(d.filter((l) => l.kind !== 'remove').map((l) => l.text).join('\n')).toBe(b);
  });
  it('folds unchanged lines', () => {
    const blocks = foldDiff(diffLines('1\n2\n3\n4\n5\n6\n7', '1\n2\n3\n4\n5\n6\nX'), 1);
    expect(blocks[0]).toEqual({ type: 'gap', count: 5 });
  });
});
