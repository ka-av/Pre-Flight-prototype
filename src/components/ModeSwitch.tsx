import type { ReviewMode, ScanResult } from '../engine/types';

interface Props {
  mode: ReviewMode;
  waiting: boolean;
  result?: ScanResult;
  onMode: (mode: ReviewMode) => void;
}

/** Badge and switch for Layer 2. It names what produced the result on screen, not only the setting. */
export function ModeSwitch({ mode, waiting, result, onMode }: Props) {
  const live = mode === 'live';
  const label = live && waiting ? 'Gemini is reviewing' : result?.mode === 'live' ? `Live AI: ${result.model}` : live && !result ? 'Live AI: Gemini' : 'Simulated AI (rules only)';
  return (
    <>
      <span className={`rounded px-1.5 py-0.5 font-semibold ${label.startsWith('Sim') ? 'bg-raised text-soft' : 'bg-brand/20 text-brand'}`}>{label}</span>
      <button onClick={() => onMode(live ? 'simulated' : 'live')} className="text-faint underline hover:text-ink">
        {live ? 'Turn AI off' : 'Turn AI on'}
      </button>
      {live && !waiting && result?.fallback && <span className="text-amber">{result.fallback}</span>}
    </>
  );
}
