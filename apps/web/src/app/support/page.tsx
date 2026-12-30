'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { formatDateTime } from '@/components/common/MedUi';
import { Async, Button, Card, Field, PageHeading, SectionHeading, Skeleton, StatusBadge } from '@/components/ui';

interface Ticket {
  id: string;
  orderId: string | null;
  category: string;
  subject: string;
  description: string;
  status: string;
  adminNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

interface NotificationItem {
  id: string;
  orderId: string | null;
  channel: string;
  eventKey: string;
  message: string;
  status: string;
  createdAt: string;
}

export default function SupportPage() {
  const me = useMe();
  const tickets = useApi<Ticket[]>(me ? '/support/tickets/mine' : null);
  const notifs = useApi<NotificationItem[]>(me ? '/notifications/mine' : null);

  const [category, setCategory] = useState('ORDER');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [orderId, setOrderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      await api('/support/tickets', {
        method: 'POST',
        body: {
          category,
          subject: subject.trim(),
          description: description.trim(),
          ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
        },
      });
      setSubject('');
      setDescription('');
      setOrderId('');
      setMsg('Support request submitted. Our operations team will review it shortly.');
      tickets.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to submit support request.');
    } finally {
      setBusy(false);
    }
  };

  if (me === undefined) return <Skeleton />;
  if (!me) {
    return (
      <Card className="mx-auto max-w-md space-y-3 py-8 text-center">
        <p className="font-title text-sm font-bold text-ink">Sign in to contact support</p>
        <Link href="/login" className="text-xs font-semibold text-primary underline">Sign in</Link>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeading
        title="Support & Notifications"
        description="Submit a complaint or order query and view your recent order alerts."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-4">
          <SectionHeading title="Submit a support request" />
          <form onSubmit={submit} className="space-y-3">
            <label className="block space-y-1 text-xs font-semibold text-ink">
              Category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded border border-border bg-white px-3 py-2 text-sm font-normal"
              >
                <option value="ORDER">Order issue</option>
                <option value="PAYMENT">Payment / refund</option>
                <option value="DELIVERY">Delivery delay / issue</option>
                <option value="PRESCRIPTION">Prescription review</option>
                <option value="ACCOUNT">Account / access</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <Field
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Brief summary of the issue"
              required
            />
            <Field
              label="Order ID (optional UUID)"
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              placeholder="Paste order UUID if applicable"
            />
            <label className="block space-y-1 text-xs font-semibold text-ink">
              Details
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                minLength={10}
                required
                placeholder="Describe what happened so our team can assist quickly."
                className="w-full rounded border border-border px-3 py-2 text-sm font-normal"
              />
            </label>
            {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
            {msg && <p role="status" className="text-xs font-semibold text-success">{msg}</p>}
            <Button type="submit" disabled={busy}>
              {busy ? 'Submitting…' : 'Submit request'}
            </Button>
          </form>
        </Card>

        <div className="space-y-4">
          <Card>
            <SectionHeading title="My support requests" />
            <Async s={tickets} empty={(d) => d.length === 0} emptyTitle="No tickets yet">
              {(list) => (
                <ul className="divide-y divide-border/60 text-xs">
                  {list.map((t) => (
                    <li key={t.id} className="space-y-1 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-ink">{t.subject}</span>
                        <StatusBadge status={t.status} />
                      </div>
                      <p className="text-inksoft">{t.description}</p>
                      {t.adminNotes && (
                        <p className="rounded bg-mist px-2 py-1 text-primary">
                          Team note: {t.adminNotes}
                        </p>
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        {t.category} · {formatDateTime(t.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Async>
          </Card>

          <Card>
            <SectionHeading title="Recent order notifications" />
            <Async s={notifs} empty={(d) => d.length === 0} emptyTitle="No notifications yet">
              {(list) => (
                <ul className="divide-y divide-border/60 text-xs">
                  {list.map((n) => (
                    <li key={n.id} className="space-y-0.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">{n.message}</span>
                        <StatusBadge status={n.status} />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {n.channel} · {formatDateTime(n.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Async>
          </Card>
        </div>
      </div>
    </div>
  );
}
