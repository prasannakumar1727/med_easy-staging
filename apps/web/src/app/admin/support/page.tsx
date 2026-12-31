'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { formatDateTime } from '@/components/common/MedUi';
import { Async, Button, Card, PageHeading, Skeleton, StatusBadge } from '@/components/ui';

interface AdminTicket {
  id: string;
  orderId: string | null;
  category: string;
  subject: string;
  description: string;
  status: string;
  adminNotes: string | null;
  customerName: string;
  customerEmail: string;
  createdAt: string;
}

export default function AdminSupportPage() {
  const me = useMe();
  const isAdmin = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const s = useApi<AdminTicket[]>(isAdmin ? '/admin/support/tickets' : null);

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const update = async (t: AdminTicket) => {
    setBusy(t.id);
    setMsg('');
    setErr('');
    try {
      await api(`/admin/support/tickets/${t.id}/update`, {
        method: 'POST',
        body: {
          status: statuses[t.id] ?? t.status,
          adminNotes: notes[t.id] ?? t.adminNotes ?? undefined,
        },
      });
      setMsg(`Updated ticket #${t.id.slice(0, 8).toUpperCase()}.`);
      s.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to update ticket.');
    } finally {
      setBusy('');
    }
  };

  if (me === undefined) return <Skeleton />;
  if (!isAdmin) return <Card className="p-6 text-center text-sm">Admin access required.</Card>;

  return (
    <div className="space-y-4">
      <PageHeading
        title="Customer Support Queue"
        description="Track, respond to, and resolve pilot user complaints and order exceptions."
      />
      {err && (
        <p role="alert" className="text-xs font-medium text-critical">
          {err}
        </p>
      )}
      {msg && (
        <p role="status" className="text-xs font-semibold text-success">
          {msg}
        </p>
      )}
      <Async s={s} empty={(d) => d.length === 0} emptyTitle="No support tickets submitted yet">
        {(tickets) => (
          <div className="space-y-3">
            {tickets.map((t) => (
              <Card key={t.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono text-inksoft">
                      #{t.id.slice(0, 8).toUpperCase()} · {t.category} · {t.customerName} (
                      {t.customerEmail})
                    </p>
                    <h2 className="font-title text-sm font-bold text-ink">{t.subject}</h2>
                  </div>
                  <StatusBadge status={t.status} />
                </div>
                <p className="text-xs text-inksoft">{t.description}</p>
                {me?.readOnly ? (
                  t.adminNotes && (
                    <p className="border-t border-border/60 pt-3 text-xs text-ink">
                      Admin note: {t.adminNotes}
                    </p>
                  )
                ) : (
                  <div className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-3">
                    <select
                      value={statuses[t.id] ?? t.status}
                      onChange={(e) => setStatuses((c) => ({ ...c, [t.id]: e.target.value }))}
                      className="min-h-9 rounded border border-border bg-white px-2 text-xs"
                    >
                      <option value="OPEN">OPEN</option>
                      <option value="IN_PROGRESS">IN_PROGRESS</option>
                      <option value="RESOLVED">RESOLVED</option>
                      <option value="CLOSED">CLOSED</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Admin resolution note"
                      value={notes[t.id] ?? t.adminNotes ?? ''}
                      onChange={(e) => setNotes((c) => ({ ...c, [t.id]: e.target.value }))}
                      className="min-h-9 flex-1 rounded border border-border px-3 text-xs"
                    />
                    <Button disabled={busy === t.id} onClick={() => void update(t)}>
                      {busy === t.id ? 'Saving…' : 'Save update'}
                    </Button>
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">{formatDateTime(t.createdAt)}</p>
              </Card>
            ))}
          </div>
        )}
      </Async>
    </div>
  );
}
