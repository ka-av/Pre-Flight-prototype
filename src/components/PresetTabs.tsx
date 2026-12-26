import type { Language } from '../engine/types';
import { PRESETS } from '../presets';

interface Props {
  active: string;
  language: Language;
  onSelect: (id: string, language: Language) => void;
}

export function PresetTabs({ active, language, onSelect }: Props) {
  return (
    <div className="grid grid-cols-2 gap-1.5 border-b border-line p-2">
      {PRESETS.map((p, i) => {
        const on = p.id === active;
        return (
          <button
            key={p.id}
            aria-pressed={on}
            onClick={() => onSelect(p.id, language)}
            className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
              on ? 'border-brand bg-brand/12 text-ink' : 'border-line bg-panel text-soft hover:border-faint hover:text-ink'
            }`}
          >
            <span className={`tabular-nums ${on ? 'text-brand' : 'text-faint'}`}>{i + 1}</span>
            <span className="truncate">{p.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function LanguageToggle({ active, language, onSelect }: Props) {
  return (
    <div role="group" aria-label="Preset language" className="flex rounded-md border border-line p-0.5">
      {(['node', 'python'] as const).map((l) => (
        <button
          key={l}
          aria-pressed={language === l}
          onClick={() => onSelect(active, l)}
          className={`rounded px-2 py-0.5 text-[12px] ${language === l ? 'bg-raised text-ink' : 'text-faint hover:text-ink'}`}
        >
          {l === 'node' ? 'Node.js' : 'Python'}
        </button>
      ))}
    </div>
  );
}
