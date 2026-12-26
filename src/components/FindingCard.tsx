import { RULES } from '../engine/ruleCatalog';
import type { Finding } from '../engine/types';
import { SignOffForm } from './SignOffForm';

interface Props {
  finding: Finding;
  blocked: boolean;
  signedReason?: string;
  onSignOff: (reason: string) => void;
  onJump: (line: number) => void;
}

const TONE = {
  RED: { badge: 'bg-red/15 text-[#ff8080]', label: 'Hard block' },
  YELLOW: { badge: 'bg-amber/15 text-amber', label: 'Warning' },
  NOTE: { badge: 'bg-raised text-soft', label: 'Note' },
};

export function FindingCard({ finding: f, blocked, signedReason, onSignOff, onJump }: Props) {
  const tone = TONE[f.severity];
  return (
    <article className={`space-y-1.5 rounded-lg border border-line bg-panel p-2.5 ${signedReason ? 'opacity-75' : ''}`}>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="flex gap-1">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${tone.badge}`}>{tone.label}</span>
          {f.source === 'llm' && <span className="rounded bg-brand/20 px-1.5 py-0.5 font-semibold text-brand">Found by AI</span>}
          {f.aiAlsoFlagged && <span className="rounded bg-brand/20 px-1.5 py-0.5 font-semibold text-brand">AI also flagged this line</span>}
        </span>
        <button onClick={() => onJump(f.line)} className="font-mono text-brand hover:underline">
          Line {f.line}
        </button>
      </div>
      <h3 className="text-[13px] font-semibold leading-snug">{f.title}</h3>
      {f.severity !== 'NOTE' && (
        <div className="rounded-md bg-raised px-2 py-1.5">
          <div className="text-[11px] font-semibold text-soft">What breaks in production?</div>
          <p className="text-[12.5px] leading-snug">{f.blastRadius}</p>
        </div>
      )}
      <details className="text-[12px] text-soft">
        <summary className="cursor-pointer select-none text-faint hover:text-ink">Cause and fix</summary>
        <dl className="mt-1 space-y-1 [overflow-wrap:anywhere]">
          <div><dt className="inline font-semibold text-ink">Found: </dt><dd className="inline">{f.why}</dd></div>
          <div><dt className="inline font-semibold text-ink">Fix: </dt><dd className="inline">{f.fixHint}</dd></div>
          <div><dt className="inline font-semibold text-ink">Why Layer {f.layer}: </dt><dd className="inline">{RULES[f.rule].owner}</dd></div>
          <div className="font-mono text-[11px] text-faint">{f.rule}</div>
        </dl>
      </details>
      {f.severity === 'YELLOW' && <SignOffForm blocked={blocked} signedReason={signedReason} onSignOff={onSignOff} />}
    </article>
  );
}
