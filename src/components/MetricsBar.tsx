import type { Metrics } from '../hooks/usePreflight';

export function MetricsBar({ metrics: m }: { metrics: Metrics }) {
  const rate = m.yellows ? `${Math.round((100 * m.overrides) / m.yellows)}%` : '0%';
  const time = m.patchToPass === undefined ? 'None yet' : m.patchToPass < 60 ? `${m.patchToPass.toFixed(1)}s` : `${Math.floor(m.patchToPass / 60)}m ${Math.round(m.patchToPass % 60)}s`;
  const items = [
    ['Hard Blocks Caught', m.hardBlocks, 'Red findings this session. The same code is counted once.'],
    ['Yellow Warnings', m.yellows, 'Yellow findings this session. The same code is counted once.'],
    ['Dev Override Rate', rate, 'Warnings signed off by a developer. A high rate suggests too many false positives.'],
    ['Patch-to-Pass Time', time, 'From the first failing scan to green, for the latest fix.'],
  ] as const;
  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t border-line px-4 py-1.5 text-[11.5px] text-faint">
      {items.map(([label, value, title]) => (
        <span key={label} title={title}>
          {label} <span className="ml-0.5 font-semibold tabular-nums text-soft">{value}</span>
        </span>
      ))}
      <span className="sm:ml-auto">Unofficial prototype, not affiliated with Razorpay</span>
    </footer>
  );
}
