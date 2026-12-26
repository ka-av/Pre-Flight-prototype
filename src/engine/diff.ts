export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** Line diff based on the longest common subsequence. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push({ kind: 'same', text: a[i], oldLine: ++i, newLine: ++j });
    else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) out.push({ kind: 'remove', text: a[i], oldLine: ++i });
    else out.push({ kind: 'add', text: b[j], newLine: ++j });
  }
  return out;
}

export type DiffBlock = { type: 'lines'; lines: DiffLine[] } | { type: 'gap'; count: number };

/** Keeps `context` unchanged lines around each change and folds the rest. */
export function foldDiff(lines: DiffLine[], context = 2): DiffBlock[] {
  const keep = lines.map((_, k) => lines.slice(Math.max(0, k - context), k + context + 1).some((l) => l.kind !== 'same'));
  const blocks: DiffBlock[] = [];
  lines.forEach((l, k) => {
    const last = blocks[blocks.length - 1];
    if (keep[k]) {
      if (last?.type === 'lines') last.lines.push(l);
      else blocks.push({ type: 'lines', lines: [l] });
    } else if (last?.type === 'gap') last.count++;
    else blocks.push({ type: 'gap', count: 1 });
  });
  return blocks;
}
