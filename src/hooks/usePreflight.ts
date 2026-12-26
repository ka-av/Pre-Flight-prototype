import { useCallback, useMemo, useRef, useState } from 'react';
import { runDeterministicRules } from '../engine/deterministicRules';
import { detectLanguage } from '../engine/lexer';
import { runLiveReview } from '../engine/liveReview';
import { buildPatch } from '../engine/patches';
import type { Finding, Language, ReviewMode, ScanResult } from '../engine/types';
import { assemble, scan } from '../engine/verdict';
import { PRESETS } from '../presets';
import { checksFor, findRecoverable, type RecoveryCheck } from '../recovery/recovery';
import { SAMPLE_ORDERS } from '../recovery/sampleOrders';

export interface Metrics {
  hardBlocks: number;
  yellows: number;
  overrides: number;
  /** Seconds from the first failing scan to GREEN, for the latest fix. */
  patchToPass?: number;
}

const EMPTY: Metrics = { hardBlocks: 0, yellows: 0, overrides: 0 };
export const isWarning = (f: Finding) => f.severity === 'YELLOW';

export function usePreflight() {
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const [language, setLanguage] = useState<Language>('node');
  const [code, setCode] = useState(PRESETS[0].code.node);
  const [result, setResult] = useState<ScanResult>();
  const [scanning, setScanning] = useState(false);
  const [mode, setMode] = useState<ReviewMode>('simulated');
  const [apiKey, setApiKey] = useState('');
  const [signOffs, setSignOffs] = useState<Record<string, string>>({});
  const [metrics, setMetrics] = useState<Metrics>(EMPTY);
  const [exposure, setExposure] = useState<RecoveryCheck[]>([]);

  const counted = useRef(new Set<string>());
  const failingSince = useRef<number | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);

  const record = useCallback((next: ScanResult) => {
    setResult(next);
    setSignOffs({});
    // Fixing the code does not undo past orders, so a clean re-scan keeps the last money bugs found.
    const checks = checksFor(next);
    if (checks.length) setExposure(checks);
    const now = performance.now();
    let patchToPass: number | undefined;
    if (next.verdict === 'GREEN') {
      if (failingSince.current !== undefined) patchToPass = (now - failingSince.current) / 1000;
      failingSince.current = undefined;
    } else failingSince.current ??= now;

    // Scanning the same code twice does not count its findings twice.
    const isNew = !counted.current.has(next.code);
    counted.current.add(next.code);
    const all = [...next.layer1, ...next.layer2];
    setMetrics((m) => ({
      ...m,
      hardBlocks: m.hardBlocks + (isNew ? all.filter((f) => f.severity === 'RED').length : 0),
      yellows: m.yellows + (isNew ? all.filter(isWarning).length : 0),
      patchToPass: patchToPass ?? m.patchToPass,
    }));
  }, []);

  const run = useCallback(
    async (source: string, lang: Language, reviewMode: ReviewMode) => {
      request.current?.abort();
      const local = scan(source, lang);
      if (reviewMode === 'simulated') {
        setScanning(false);
        record(local);
        return;
      }
      const controller = new AbortController();
      request.current = controller;
      setScanning(true);
      setResult(undefined);
      try {
        const start = performance.now();
        const review = await runLiveReview(source, lang, apiKey, controller.signal);
        const layer1 = runDeterministicRules(source, lang);
        record(assemble(source, lang, 'live', layer1, review, local.layer1Ms, performance.now() - start));
        setScanning(false);
      } catch {
        // A newer scan replaced this one.
      }
    },
    [apiKey, record],
  );

  const runScan = () => {
    const known = PRESETS.some((p) => p.code[language] === code || p.patched?.[language] === code);
    const lang = known || !code.trim() ? language : detectLanguage(code);
    setLanguage(lang);
    void run(code, lang, mode);
  };

  const load = (id: string, lang: Language) => {
    const source = PRESETS.find((p) => p.id === id)!.code[lang];
    setPresetId(id);
    setLanguage(lang);
    setCode(source);
    setExposure([]);
    failingSince.current = undefined;
    void run(source, lang, mode);
  };

  const patch = useMemo(() => (result && result.code === code ? buildPatch(result) : undefined), [result, code]);

  const applyPatch = () => {
    if (!patch || !result) return;
    setCode(patch.code);
    void run(patch.code, result.language, mode);
  };

  const signOff = (finding: Finding, reason: string) => {
    const text = reason.trim();
    if (!text || !result || result.verdict === 'RED' || !isWarning(finding) || signOffs[finding.id]) return;
    setSignOffs((s) => ({ ...s, [finding.id]: text }));
    setMetrics((m) => ({ ...m, overrides: m.overrides + 1 }));
  };

  const reset = () => {
    request.current?.abort();
    counted.current.clear();
    failingSince.current = undefined;
    setPresetId(PRESETS[0].id);
    setLanguage('node');
    setCode(PRESETS[0].code.node);
    setResult(undefined);
    setScanning(false);
    setMode('simulated');
    setApiKey('');
    setSignOffs({});
    setMetrics(EMPTY);
    setExposure([]);
  };

  const recovery = useMemo(() => findRecoverable(SAMPLE_ORDERS, exposure), [exposure]);

  return {
    presetId, language, code, setCode, result, scanning, mode, setMode, apiKey, setApiKey, signOffs, metrics, patch, recovery,
    stale: !!result && result.code !== code,
    runScan, load, applyPatch, signOff, reset,
  };
}
