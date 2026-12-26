import { useState } from 'react';

interface Props {
  blocked: boolean;
  signedReason?: string;
  onSignOff: (reason: string) => void;
}

export function SignOffForm({ blocked, signedReason, onSignOff }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (signedReason) return <p className="border-t border-line pt-1.5 text-soft">Signed off: “{signedReason}”</p>;
  if (blocked) return <p className="border-t border-line pt-1.5 text-faint">Sign-off opens once the red blocks are fixed.</p>;
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="rounded border border-amber/50 px-2 py-0.5 text-[12px] font-medium text-amber hover:bg-amber/10">
        Sign off
      </button>
    );
  return (
    <form
      className="flex gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onSignOff(reason);
      }}
    >
      <input
        autoFocus
        aria-label="Reason for sign-off"
        value={reason}
        maxLength={140}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Verified in upstream Express middleware"
        className="min-w-0 flex-1 rounded border border-line bg-canvas px-2 py-1 text-[12px] placeholder:text-faint"
      />
      <button disabled={!reason.trim()} className="rounded bg-amber px-2 text-[12px] font-semibold text-canvas disabled:opacity-40">
        Confirm
      </button>
    </form>
  );
}
