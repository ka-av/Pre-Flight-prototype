import { useEffect, useState } from 'react';
import { writeMessage, type Draft } from '../recovery/liveMessage';
import { rupees, type RecoveryCase, type RecoveryReport } from '../recovery/recovery';

interface Props {
  report: RecoveryReport;
  live: boolean;
  scanned: boolean;
  /** The current code passes, so only past orders are left to fix. */
  fixed: boolean;
}

const KIND = {
  UNDERPAID: { label: 'Underpaid', tone: 'bg-red/15 text-[#ff8080]' },
  FULFILLED_TWICE: { label: 'Fulfilled twice', tone: 'bg-amber/15 text-amber' },
  REVIEW: { label: 'Needs a person', tone: 'bg-raised text-soft' },
};

function Message({ item, live }: { item: RecoveryCase; live: boolean }) {
  const [draft, setDraft] = useState<Draft>();
  const writing = live && !!item.message && !draft;
  useEffect(() => {
    if (!live || !item.message) return;
    const controller = new AbortController();
    writeMessage(item, controller.signal).then((d) => !controller.signal.aborted && setDraft(d), () => {});
    return () => controller.abort();
  }, [item, live]);

  const byAi = live && draft?.model;
  const label = writing ? 'Gemini is writing' : byAi ? `Written by ${draft.model}` : live && draft?.fallback ? `Template, no AI: ${draft.fallback}` : 'Template, no AI';
  return (
    <section aria-label="Recovery message" className="flex min-h-0 flex-col p-3">
      <h2 className="text-[13px] font-semibold">Recovery message</h2>
      {item.message && (
        <p className="mt-0.5 text-[11px]">
          <span className={`inline-block rounded px-1.5 py-0.5 font-semibold ${byAi || writing ? 'bg-brand/20 text-brand' : 'bg-raised text-soft'}`}>{label}</span>
        </p>
      )}
      <div aria-live="polite" className="mt-2 min-h-0 flex-1 overflow-y-auto whitespace-pre-line rounded-md bg-panel p-2.5 text-[12.5px] leading-snug">
        {!item.message
          ? 'No draft. The order data does not show what the customer owes, so a person needs to check it first.'
          : writing
            ? <span className="text-faint">Writing a message for {item.order.id}.</span>
            : byAi ? draft.text : item.message}
      </div>
      <p className="mt-2 text-[12px] text-soft">{byAi ? 'Amounts and order ID checked against the order. ' : ''}Nothing is sent. A person reviews each message first.</p>
    </section>
  );
}

export function RecoveryPanel({ report, live, scanned, fixed }: Props) {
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
        <Message key={`${active.order.id}:${active.kind}:${live}`} item={active} live={live} />
      </div>
    </div>
  );
}
