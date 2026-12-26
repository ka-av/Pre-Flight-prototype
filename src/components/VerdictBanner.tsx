import type { Patch } from '../engine/patches';
import type { ScanResult } from '../engine/types';

const COPY = {
  RED: { label: 'RED — DEPLOY BLOCKED', box: 'border-red/50 bg-red/12', text: 'text-red' },
  YELLOW: { label: 'YELLOW — REVIEW REQUIRED (FAIL-CLOSED)', box: 'border-amber/50 bg-amber/10', text: 'text-amber' },
  STALE: { label: 'SCAN OUT OF DATE', box: 'border-line bg-panel', text: 'text-soft' },
  GREEN: { label: 'GREEN — PRE-FLIGHT PASSED', box: 'border-green/50 bg-green/12', text: 'text-green' },
};

interface Props {
  result?: ScanResult;
  scanning: boolean;
  stale: boolean;
  signedOff: number;
  patch?: Patch;
  onApply: () => void;
}

export function VerdictBanner({ result, scanning, stale, signedOff, patch, onApply }: Props) {
  if (!result) {
    return (
      <div aria-live="polite" className="flex h-[68px] items-center rounded-lg border border-line bg-panel px-4">
        <div>
          <div className="text-[15px] font-semibold">{scanning ? 'Gemini is reviewing the code' : 'Ready to scan'}</div>
          <div className="text-soft">{scanning ? 'Layer 1 found no hard block. The verdict appears when both layers are done.' : 'Run the scan, or pick a preset to scan it right away.'}</div>
        </div>
      </div>
    );
  }
  const { verdict, layer1, layer2 } = result;
  // An old verdict must not look like approval of the new code.
  const copy = COPY[stale ? 'STALE' : verdict];
  const all = [...layer1, ...layer2];
  const reds = all.filter((f) => f.severity === 'RED').length;
  const yellows = all.filter((f) => f.severity === 'YELLOW').length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  let detail: string;
  if (stale) detail = 'The code has changed since this scan. Run it again.';
  else if (verdict === 'RED') detail = `${plural(reds, 'hard block')}${yellows ? ` and ${plural(yellows, 'warning')}` : ''}. Hard blocks cannot be signed off.`;
  else if (verdict === 'YELLOW') detail = signedOff ? `${signedOff} of ${plural(yellows, 'warning')} signed off by a developer.` : `${plural(yellows, 'warning')}. Fix or sign off each one with a reason.`;
  else detail = 'Every Layer 1 rule passed, and Layer 2 found proof for each safety check.';

  return (
    <div
      key={`${copy.label}:${result.code.length}`}
      aria-live="polite"
      className={`verdict-in flex h-[68px] items-center justify-between gap-3 rounded-lg border px-4 ${copy.box}`}
    >
      <div className="min-w-0">
        <div className={`text-[16px] font-semibold ${copy.text}`}>{copy.label}</div>
        <div className="truncate text-ink">{detail}</div>
      </div>
      {patch && !stale && (
        <button onClick={onApply} className="shrink-0 rounded-md bg-brand px-3 py-2 font-semibold text-[#04101f] hover:bg-[#5aabff]">
          Apply Fix &amp; Re-Scan
        </button>
      )}
    </div>
  );
}
