'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { formatDateTime } from '@/components/common/MedUi';
import { Button } from '@/components/ui';

interface RxMessage {
  id: string;
  senderRole: 'CUSTOMER' | 'PHARMACIST';
  senderName: string;
  body: string;
  createdAt: string;
}

export function RxMessagesPanel({ prescriptionId }: { prescriptionId: string }) {
  const s = useApi<RxMessage[]>(`/prescriptions/${prescriptionId}/messages`);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (body.trim().length < 2) return;
    setErr('');
    setBusy(true);
    try {
      await api(`/prescriptions/${prescriptionId}/messages`, {
        method: 'POST',
        body: { body: body.trim() },
      });
      setBody('');
      s.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to send message.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-border bg-background p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-inksoft">
        Clarification Messages
      </p>
      {s.data && s.data.length > 0 ? (
        <ul className="space-y-1.5 text-xs">
          {s.data.map((m) => (
            <li
              key={m.id}
              className={`rounded border px-2.5 py-1.5 ${
                m.senderRole === 'PHARMACIST'
                  ? 'border-primary/30 bg-mist text-ink'
                  : 'border-border bg-white text-ink'
              }`}
            >
              <span className="font-semibold">
                {m.senderRole === 'PHARMACIST' ? 'Pharmacist' : 'Customer'} ({m.senderName})
              </span>
              <span className="ml-2 text-[10px] text-inksoft">{formatDateTime(m.createdAt)}</span>
              <p className="mt-0.5">{m.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-inksoft">No clarification messages yet.</p>
      )}
      <form onSubmit={send} className="flex gap-2">
        <input
          type="text"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write a clarification note…"
          className="min-h-8 flex-1 rounded border border-border bg-white px-2.5 text-xs"
        />
        <Button type="submit" disabled={busy || body.trim().length < 2} className="min-h-8 px-3 py-1">
          {busy ? 'Sending…' : 'Send'}
        </Button>
      </form>
      {err && <p role="alert" className="text-[11px] text-critical">{err}</p>}
    </div>
  );
}
