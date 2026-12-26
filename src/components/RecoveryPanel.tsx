import { useState } from 'react';
import { rupees, type RecoveryReport } from '../recovery/recovery';

interface Props {
  report: RecoveryReport;
  scanned: boolean;
  /** The current code passes, so only past orders are left to fix. */
  fixed: boolean;
}

const KIND = {
  UNDERPAID: { label: 'Underpaid', tone: 'bg-red/15 text-[#ff8080]' },
  FULFILLED_TWICE: { label: 'Fulfilled twice', tone: 'bg-amber/15 text-amber' },
  REVIEW: { label: 'Needs a person', tone: 'bg-raised text-soft' },
};

export function RecoveryPanel({ report, scanned, fixed }: Props) {
  const [picked, setPicked] = useState(0);
  const { cases } = report;
  if (!cases.length) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center rounded-lg border border-line px-6 text-center text-soft">
        {scanned ? 'This scan found no bug that points to underpaid or twice-fulfilled orders.' : 'Run a scan first. If it finds a money bug, this checks sample orders for the damage.'}
      </div>
    );
  }
  const index = Math.min(picked, cases.length - 1);
  const active = cases[index];
  const confirmed = cases.filter((c) => c.kind !== 'REVIEW').length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
        <div>
          <div className="text-[18px] font-semibold tabular-nums">{rupees(report.totalPaise)} at risk</div>
          <p className="text-[12px] text-soft">
            {confirmed} of {report.checkedOrders} sample orders. {fixed ? 'The code is fixed, but these orders already went out.' : 'Fix the code before contacting anyone.'}
          </p>
        </div>
        <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[11px] font-semibold text-soft">Sample data</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <ul aria-label="Affected sample orders" className="min-h-0 space-y-1.5 overflow-y-auto border-line p-2 sm:border-r">
          {cases.map((c, i) => (
            <li key={`${c.order.id}:${c.kind}`}>
              <button
                aria-pressed={i === index}
                onClick={() => setPicked(i)}
                className={`w-full rounded-lg border p-2 text-left ${i === index ? 'border-brand bg-raised' : 'border-line bg-panel hover:border-faint'}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${KIND[c.kind].tone}`}>{KIND[c.kind].label}</span>
                  <span className="font-semibold tabular-nums">{c.kind === 'REVIEW' ? 'Not counted' : rupees(c.atRiskPaise)}</span>
                </span>
                <span className="mt-1 block text-[12.5px]">{c.order.item} <span className="font-mono text-[11px] text-faint">{c.order.id}</span></span>
                <span className="block text-[12px] leading-snug text-soft">{c.reason}</span>
              </button>
            </li>
          ))}
        </ul>
        <section aria-label="Recovery message" className="flex min-h-0 flex-col p-3">
          <h2 className="text-[13px] font-semibold">Recovery message</h2>
          <p className="mt-0.5 text-[11px] text-soft">
            <span className="rounded bg-raised px-1.5 py-0.5 font-semibold">Simulated AI draft (template, no LLM)</span>
          </p>
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto whitespace-pre-line rounded-md bg-panel p-2.5 text-[12.5px] leading-snug">
            {active.message ?? 'No draft. The order data does not show what the customer owes, so a person needs to check it first.'}
          </div>
          <p className="mt-2 text-[12px] text-soft">Nothing is sent. A person reviews each message first.</p>
        </section>
      </div>
    </div>
  );
}
