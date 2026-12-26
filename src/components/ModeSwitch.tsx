import type { ReviewMode } from '../engine/types';

interface Props {
  mode: ReviewMode;
  apiKey: string;
  onMode: (mode: ReviewMode) => void;
  onKey: (key: string) => void;
}

/** Badge and switch for Layer 2. The key stays in memory and is never saved. */
export function ModeSwitch({ mode, apiKey, onMode, onKey }: Props) {
  const live = mode === 'live';
  return (
    <>
      <button
        onClick={() => onMode(live ? 'simulated' : 'live')}
        title={live ? 'Switch to simulated mode' : 'Switch to a live LLM with your own key'}
        className={`rounded px-1.5 py-0.5 font-semibold ${live ? 'bg-brand/20 text-brand' : 'bg-raised text-soft hover:text-ink'}`}
      >
        {live ? 'Live LLM' : 'Simulated AI Mode (No Key Required)'}
      </button>
      {live && (
        <input
          type="password"
          autoComplete="off"
          aria-label="Anthropic API key"
          value={apiKey}
          onChange={(e) => onKey(e.target.value)}
          placeholder="Anthropic API key"
          title="Kept in memory for this tab only. Sent to /api/review for each scan and never stored."
          className="w-32 rounded border border-line bg-panel px-1.5 py-0.5 placeholder:text-faint"
        />
      )}
    </>
  );
}
