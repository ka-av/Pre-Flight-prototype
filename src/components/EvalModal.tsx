import { useEffect, useRef, useState } from 'react';
import { runEvals, summaryRows } from '../engine/evalRunner';
import type { Verdict } from '../engine/types';

const TONE: Record<Verdict, string> = { RED: 'text-[#ff8080]', YELLOW: 'text-amber', GREEN: 'text-green' };

export function EvalModal({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [{ report, took }] = useState(() => {
    const start = performance.now();
    const r = runEvals();
    return { report: r, took: performance.now() - start };
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      aria-labelledby="eval-title"
      className="m-auto w-[min(880px,94vw)] rounded-xl border border-line bg-canvas p-0 text-ink backdrop:bg-black/65"
    >
      <div className="flex max-h-[92vh] flex-col">
        <header className="flex items-start justify-between gap-4 px-5 pt-4">
          <div>
            <h2 id="eval-title" className="text-[16px] font-semibold">Eval results</h2>
            <p className="text-soft">All 15 labelled snippets just ran in your browser in {Math.max(1, Math.round(took))}ms, using the rules only, with no AI.</p>
          </div>
          <button onClick={() => dialog.current?.close()} className="rounded-md border border-line px-2.5 py-1 text-soft hover:text-ink">Close</button>
        </header>
        <div className="grid grid-cols-2 gap-2 px-5 py-3 sm:grid-cols-4">
          {summaryRows(report).map((r) => (
            <div key={r.metric} className="rounded-lg border border-line bg-panel px-3 py-2">
              <div className="text-[20px] font-semibold tabular-nums">{r.result.split(' (')[0]}</div>
              <div className="text-[12px] leading-snug text-soft">{r.metric}</div>
              <div className="text-[11px] text-faint">Target {r.target}</div>
            </div>
          ))}
        </div>
        <div className="min-h-0 overflow-y-auto border-y border-line">
          <table className="w-full text-left text-[12px]">
            <thead className="sticky top-0 bg-raised text-soft">
              <tr>{['#', 'Stack', 'Snippet', 'Expected', 'Actual', 'Match'].map((h) => <th key={h} className="px-3 py-1.5 font-medium first:pl-5">{h}</th>)}</tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.testCase.id} className="border-t border-line">
                  <td className="py-1 pl-5 pr-3 font-mono text-faint">{r.testCase.id}</td>
                  <td className="px-3 text-soft">{r.testCase.language === 'node' ? 'Node.js' : 'Python'}</td>
                  <td className="px-3">{r.testCase.title}</td>
                  <td className={`px-3 font-medium ${TONE[r.testCase.expected]}`}>{r.testCase.expected}</td>
                  <td className={`px-3 font-medium ${TONE[r.verdict]}`}>{r.verdict}</td>
                  <td className={`px-3 ${r.pass ? 'text-green' : 'text-red'}`}>{r.pass ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 text-[12px] text-soft">
          {report.bugsHardBlocked} of {report.bugs} bugs are hard-blocked. The wrong-secret bug is a Layer 2 warning by design. These snippets were written alongside the rules, so the scores show the
          rules work as designed. They do not measure accuracy on real merchant code.
        </p>
      </div>
    </dialog>
  );
}
