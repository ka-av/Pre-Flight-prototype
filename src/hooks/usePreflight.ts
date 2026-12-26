import { useCallback, useMemo, useRef, useState } from 'react';
import { detectLanguage } from '../engine/lexer';
import { mergeLlmReview, runLiveReview } from '../engine/liveReview';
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
  const [mode, setMode] = useState<ReviewMode>('live');
  const [signOffs, setSignOffs] = useState<Record<string, string>>({});
  const [metrics, setMetrics] = useState<Metrics>(EMPTY);
  const [exposure, setExposure] = useState<RecoveryCheck[]>([]);

  const counted = useRef(new Map<string, { reds: number; yellows: number }>());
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
    const all = [...next.layer1, ...next.layer2];
    const before = counted.current.get(next.code) ?? { reds: 0, yellows: 0 };
    const reds = Math.max(before.reds, all.filter((f) => f.severity === 'RED').length);
    const yellows = Math.max(before.yellows, all.filter(isWarning).length);
    counted.current.set(next.code, { reds, yellows });
    setMetrics((m) => ({
      ...m,
      hardBlocks: m.hardBlocks + reds - before.reds,
      yellows: m.yellows + yellows - before.yellows,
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
      // A hard block does not depend on the AI, so show it now. Anything else waits for the review.
      if (local.verdict === 'RED') record(local);
      else setResult(undefined);
      try {
        const start = performance.now();
        const reply = await runLiveReview(source, lang, controller.signal);
        if ('error' in reply) record({ ...local, fallback: reply.error });
        else {
          const review = mergeLlmReview(source, local.layer1, { findings: local.layer2, evidence: local.evidence }, reply.review);
          record(assemble(source, lang, review.layer1, review, local.layer1Ms, performance.now() - start, { mode: 'live', model: reply.model, savedReply: reply.saved }));
        }
        setScanning(false);
      } catch {
        // A newer scan replaced this one.
      }
    },
    [record],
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
    setMode('live');
    setSignOffs({});
    setMetrics(EMPTY);
    setExposure([]);
  };

  const recovery = useMemo(() => findRecoverable(SAMPLE_ORDERS, exposure), [exposure]);

  return {
    presetId, language, code, setCode, result, scanning, mode, setMode, signOffs, metrics, patch, recovery,
    stale: !!result && result.code !== code,
    runScan, load, applyPatch, signOff, reset,
  };
}
