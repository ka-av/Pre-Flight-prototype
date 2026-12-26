import { useMemo } from 'react';
import { diffLines, foldDiff } from '../engine/diff';
import type { Patch } from '../engine/patches';

interface Props {
  before: string;
  patch?: Patch;
  scanned: boolean;
  green: boolean;
}

export function DiffView({ before, patch, scanned, green }: Props) {
  const blocks = useMemo(() => (patch ? foldDiff(diffLines(before, patch.code)) : []), [before, patch]);
  if (!patch) {
    const text = !scanned
      ? 'Run a scan to see a suggested patch.'
      : green
        ? 'Nothing to fix. This code passed.'
        : 'No automatic fix is safe here. Open a finding to see what to change.';
    return <div className="grid min-h-0 flex-1 place-items-center rounded-lg border border-line text-soft">{text}</div>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line">
      <p className="border-b border-line px-3 py-2 text-[12px] text-soft">
        {patch.kind === 'reviewed'
          ? 'Complete patch written for this preset. It covers the findings from both layers.'
          : `Automatic edits only. ${patch.manual.length ? `${patch.manual.length} finding${patch.manual.length === 1 ? '' : 's'} will still need you.` : 'They cover every finding.'}`}
      </p>
      <div className="min-h-0 flex-1 overflow-auto bg-panel font-mono text-[11.5px] leading-[18px]">
        <div className="w-max min-w-full">
          {blocks.map((b, i) =>
            b.type === 'gap' ? (
              <div key={i} className="bg-canvas px-3 py-0.5 text-faint">{b.count} unchanged lines</div>
            ) : (
              b.lines.map((l, k) => (
                <div key={`${i}-${k}`} className={`flex whitespace-pre ${l.kind === 'add' ? 'bg-green/12' : l.kind === 'remove' ? 'bg-red/12' : ''}`}>
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-faint">{l.oldLine && l.kind !== 'add' ? l.oldLine : ''}</span>
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-faint">{l.newLine && l.kind !== 'remove' ? l.newLine : ''}</span>
                  <span className={`w-4 shrink-0 select-none ${l.kind === 'add' ? 'text-green' : 'text-red'}`}>{l.kind === 'add' ? '+' : l.kind === 'remove' ? '−' : ''}</span>
                  <span className={`pr-4 ${l.kind === 'same' ? 'text-soft' : 'text-ink'}`}>{l.text || ' '}</span>
                </div>
              ))
            ),
          )}
        </div>
      </div>
    </div>
  );
}
