import { useEffect, useMemo, useState } from 'react';
import { CodeEditor } from './components/CodeEditor';
import { DiffView } from './components/DiffView';
import { EvalModal } from './components/EvalModal';
import { LayerPanel } from './components/LayerPanel';
import { MetricsBar } from './components/MetricsBar';
import { ModeSwitch } from './components/ModeSwitch';
import { LanguageToggle, PresetTabs } from './components/PresetTabs';
import { RecoveryPanel } from './components/RecoveryPanel';
import { VerdictBanner } from './components/VerdictBanner';
import type { Severity } from './engine/types';
import { usePreflight } from './hooks/usePreflight';

export default function App() {
  const pf = usePreflight();
  const [tab, setTab] = useState<'findings' | 'diff' | 'recovery'>('findings');
  const [showEvals, setShowEvals] = useState(false);
  const [focus, setFocus] = useState<{ line: number; tick: number }>();

  const marks = useMemo(() => {
    const map = new Map<number, Severity>();
    if (!pf.result || pf.stale) return map;
    for (const f of [...pf.result.layer1, ...pf.result.layer2]) if (f.severity !== 'NOTE' && map.get(f.line) !== 'RED') map.set(f.line, f.severity);
    return map;
  }, [pf.result, pf.stale]);

  // Bring the most serious finding into view after each scan.
  useEffect(() => {
    const r = pf.result;
    if (!r) return;
    const first = [...r.layer1, ...r.layer2].find((f) => f.severity === 'RED') ?? [...r.layer1, ...r.layer2].find((f) => f.severity === 'YELLOW');
    setFocus((f) => ({ line: first?.line ?? 1, tick: (f?.tick ?? 0) + 1 }));
  }, [pf.result]);

  const jump = (line: number) => setFocus((f) => ({ line, tick: (f?.tick ?? 0) + 1 }));
  const changes = pf.patch ? 'Diff' : 'Diff (none)';
  const affected = pf.recovery.cases.length;
  const tabs = { findings: 'Findings by layer', diff: changes, recovery: affected ? `Recovery (${affected})` : 'Recovery' };
  const layerProps = { result: pf.result, stale: pf.stale, signOffs: pf.signOffs, onSignOff: pf.signOff, onJump: jump };

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <span aria-hidden className="grid size-6 place-items-center rounded-md bg-brand text-[13px] font-bold text-canvas">✓</span>
        <h1 className="text-[15px] font-semibold">Razorpay Pre-Flight</h1>
        <p className="hidden text-soft md:block">Catch payment bugs before go-live. When unsure, it stops and asks.</p>
        <button onClick={() => setShowEvals(true)} className="ml-auto rounded-md border border-line px-2.5 py-1 text-[12px] text-soft hover:border-faint hover:text-ink">
          View Eval Results
        </button>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)]">
        <section aria-label="Code" className="flex h-[70vh] min-h-0 flex-col border-line lg:h-auto lg:border-r">
          <PresetTabs active={pf.presetId} language={pf.language} onSelect={(id, l) => { pf.load(id, l); setTab('findings'); }} />
          <CodeEditor code={pf.code} language={pf.language} marks={marks} focus={focus} onChange={pf.setCode} />
          {pf.mode === 'live' && (
            <p className="shrink-0 border-t border-line px-3 py-1 text-[11.5px] text-soft">
              Scans go to Google Gemini, which may learn from them. Don't paste private code or keys.
            </p>
          )}
          <div className="flex shrink-0 items-center gap-2 border-t border-line p-2">
            <button onClick={() => { pf.runScan(); setTab('findings'); }} className="rounded-md bg-brand px-4 py-2 font-semibold text-[#04101f] hover:bg-[#5aabff]">
              Run Pre-Flight Scan
            </button>
            <button onClick={() => { pf.reset(); setTab('findings'); setFocus({ line: 1, tick: 0 }); }} className="rounded-md border border-line px-3 py-2 text-soft hover:border-faint hover:text-ink">
              Reset Demo
            </button>
            <div className="ml-auto">
              <LanguageToggle active={pf.presetId} language={pf.language} onSelect={(id, l) => { pf.load(id, l); setTab('findings'); }} />
            </div>
          </div>
        </section>

        <section aria-label="Results" className="flex h-[90vh] min-h-0 flex-col gap-2 p-2 lg:h-auto">
          <VerdictBanner result={pf.result} scanning={pf.scanning} stale={pf.stale} signedOff={Object.keys(pf.signOffs).length} patch={pf.patch} onApply={() => { pf.applyPatch(); setTab('findings'); }} />
          <div role="tablist" className="flex gap-1">
            {(['findings', 'diff', 'recovery'] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`rounded-md px-3 py-1 text-[12.5px] font-medium ${tab === t ? 'bg-raised text-ink' : 'text-faint hover:text-ink'}`}
              >
                {tabs[t]}
              </button>
            ))}
          </div>
          {tab === 'findings' ? (
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
              <LayerPanel layer={1} {...layerProps} />
              <LayerPanel layer={2} {...layerProps} control={<ModeSwitch mode={pf.mode} waiting={pf.scanning} result={pf.stale ? undefined : pf.result} onMode={pf.setMode} />} />
            </div>
          ) : tab === 'recovery' ? (
            <RecoveryPanel report={pf.recovery} live={pf.mode === 'live'} scanned={!!pf.result} fixed={!pf.stale && pf.result?.verdict === 'GREEN'} />
          ) : (
            <DiffView before={pf.code} patch={pf.patch} scanned={!!pf.result && !pf.stale} green={pf.result?.verdict === 'GREEN'} />
          )}
        </section>
      </main>
      <MetricsBar metrics={pf.metrics} />
      {showEvals && <EvalModal onClose={() => setShowEvals(false)} />}
    </div>
  );
}
