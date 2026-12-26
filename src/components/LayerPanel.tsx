import type { ReactNode } from 'react';
import type { Finding, ScanResult } from '../engine/types';
import { FindingCard } from './FindingCard';

interface Props {
  layer: 1 | 2;
  result?: ScanResult;
  signOffs: Record<string, string>;
  stale: boolean;
  /** Mode badge and switch, shown in Layer 2. */
  control?: ReactNode;
  onSignOff: (finding: Finding, reason: string) => void;
  onJump: (line: number) => void;
}

const COPY = {
  1: {
    name: 'Layer 1: Deterministic Gate',
    tag: 'No AI',
    budget: '<5ms',
    owns: 'Owns what the code can prove: keys, HMAC, amounts, raw body, URLs.',
    clear: 'All five deterministic rules passed.',
  },
  2: {
    name: 'Layer 2: Fail-Closed AI Auditor',
    tag: '',
    budget: '~800ms (target)',
    owns: 'Owns what needs judgement: fulfilment, retries, secret scope, missing context.',
    clear: 'No warnings. Proof found in the code:',
  },
};

const ms = (n: number) => (n < 1 ? '<1ms' : n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`);

export function LayerPanel({ layer, result: latest, stale, signOffs, control, onSignOff, onJump }: Props) {
  const copy = COPY[layer];
  const result = stale ? undefined : latest;
  const findings = result ? (layer === 1 ? result.layer1 : result.layer2) : [];
  const measured = result && (layer === 1 ? result.layer1Ms : result.layer2Ms);
  const clear = result && !findings.some((f) => f.severity !== 'NOTE');

  return (
    <section aria-label={copy.name} className="flex min-h-0 min-w-0 flex-col rounded-lg border border-line bg-canvas">
      <header className="space-y-1 border-b border-line px-3 py-2">
        <h2 className="text-[13px] font-semibold">{copy.name}</h2>
        <div className="flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          {copy.tag && <span className="rounded bg-raised px-1.5 py-0.5 font-semibold text-soft">{copy.tag}</span>}
          {control}
        </div>
        <p className="text-[12px] leading-snug text-soft">{copy.owns}</p>
        <p className="font-mono text-[11px] text-faint">
          Budget {copy.budget}
          {measured !== undefined && <span className="text-soft"> · this scan {ms(measured)}{layer === 2 && result?.savedReply ? ', saved AI reply' : ''}</span>}
        </p>
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {clear && (
          <div className="rounded-lg border border-green/40 bg-green/10 p-2.5 text-[12.5px]">
            <p className="font-medium">{copy.clear}</p>
            {layer === 2 && (
              <ul className="mt-1.5 space-y-1 text-soft">
                {result.evidence.map((e) => (
                  <li key={e} className="flex gap-1.5"><span aria-hidden className="text-green">✓</span>{e}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {findings.map((f) => (
          <FindingCard
            key={`${result!.code.length}:${f.id}`}
            finding={f}
            blocked={result!.verdict === 'RED'}
            signedReason={signOffs[f.id]}
            onSignOff={(reason) => onSignOff(f, reason)}
            onJump={onJump}
          />
        ))}
      </div>
    </section>
  );
}
