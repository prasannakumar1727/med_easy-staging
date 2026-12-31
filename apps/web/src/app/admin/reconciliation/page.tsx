'use client';
import { useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { formatDateTime } from '@/components/common/MedUi';
import {
  Async,
  Button,
  Card,
  MetricCard,
  PageHeading,
  SectionHeading,
  Skeleton,
  StatusBadge,
} from '@/components/ui';

interface ReconResponse {
  reportDate: string;
  summary: {
    upiCapturedPaise: string;
    codCollectedPaise: string;
    codPendingPaise: string;
    refundsProcessedPaise: string;
    pharmacyPayablePaise: string;
    pharmacySettledPaise: string;
    deliveryPayablePaise: string;
    deliverySettledPaise: string;
    discrepancyCount: number;
  };
  runs: {
    id: string;
    reportDate: string;
    upiCapturedPaise: string;
    codCollectedPaise: string;
    refundsProcessedPaise: string;
    discrepancyCount: number;
    notes: string | null;
    createdAt: string;
  }[];
}

interface AdminNotif {
  id: string;
  channel: string;
  eventKey: string;
  message: string;
  status: string;
  attempts: number;
  lastError: string | null;
  email: string | null;
  createdAt: string;
}

export default function AdminReconciliationPage() {
  const me = useMe();
  const isAdmin = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const recon = useApi<ReconResponse>(isAdmin ? '/admin/reconciliation/summary' : null);
  const notifs = useApi<AdminNotif[]>(isAdmin ? '/admin/notifications' : null);

  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const runExpire = async () => {
    setBusy('expire');
    setErr('');
    setMsg('');
    try {
      const res = await api<{ expiredCount: number }>('/admin/jobs/expire-stale-orders', {
        method: 'POST',
        body: {},
      });
      setMsg(`Expired ${res.expiredCount} stale pending-payment order(s) and released stock.`);
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to expire stale orders.');
    } finally {
      setBusy('');
    }
  };

  const closeDay = async (date: string) => {
    setBusy('close');
    setErr('');
    setMsg('');
    try {
      await api('/admin/reconciliation/close-day', {
        method: 'POST',
        body: { date, notes: 'Daily pilot reconciliation snapshot' },
      });
      setMsg(`Recorded reconciliation snapshot for ${date}.`);
      recon.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to close reconciliation day.');
    } finally {
      setBusy('');
    }
  };

  const retryNotif = async (id: string) => {
    setBusy(id);
    setErr('');
    setMsg('');
    try {
      const res = await api<{ status: string; lastError: string | null }>(
        `/admin/notifications/${id}/retry`,
        { method: 'POST' },
      );
      setMsg(`Retry result: ${res.status}${res.lastError ? ` (${res.lastError})` : ''}`);
      notifs.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to retry notification.');
    } finally {
      setBusy('');
    }
  };

  if (me === undefined) return <Skeleton />;
  if (!isAdmin) return <Card className="p-6 text-center text-sm">Admin access required.</Card>;

  return (
    <div className="space-y-4">
      <PageHeading
        title="Daily Reconciliation & Operations"
        description="Reconcile UPI/COD collections, refunds, settlements, stale orders, and notification retries."
        action={
          <div className="flex flex-wrap gap-2">
            {me?.readOnly ? (
              <span className="text-xs text-inksoft">Read-only demo: actions are disabled</span>
            ) : (
              <>
                <a
                  href="/api/v1/admin/reports/orders.csv"
                  className="inline-flex min-h-9 items-center rounded border border-primary bg-white px-3 text-xs font-semibold text-primary hover:bg-mist"
                >
                  Export Orders CSV
                </a>
                <Button
                  variant="ghost"
                  disabled={busy === 'expire'}
                  onClick={() => void runExpire()}
                >
                  {busy === 'expire' ? 'Checking…' : 'Expire Stale Orders'}
                </Button>
              </>
            )}
          </div>
        }
      />

      {err && (
        <p role="alert" className="text-xs font-medium text-critical">
          {err}
        </p>
      )}
      {msg && (
        <p
          role="status"
          className="rounded bg-successbg px-3 py-2 text-xs font-semibold text-success"
        >
          {msg}
        </p>
      )}

      <Async s={recon}>
        {(d) => (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard label="UPI Captured" value={rupees(d.summary.upiCapturedPaise)} accent />
              <MetricCard label="COD Collected" value={rupees(d.summary.codCollectedPaise)} />
              <MetricCard label="COD Pending" value={rupees(d.summary.codPendingPaise)} />
              <MetricCard
                label="Refunds Processed"
                value={rupees(d.summary.refundsProcessedPaise)}
              />
              <MetricCard label="Pharmacy Payable" value={rupees(d.summary.pharmacyPayablePaise)} />
              <MetricCard label="Pharmacy Settled" value={rupees(d.summary.pharmacySettledPaise)} />
              <MetricCard label="Rider Payable" value={rupees(d.summary.deliveryPayablePaise)} />
              <MetricCard
                label="Ledger Discrepancies"
                value={d.summary.discrepancyCount}
                detail={
                  d.summary.discrepancyCount === 0 ? 'All PAID orders reconciled' : 'Action needed'
                }
              />
            </div>

            <Card className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-inksoft">
                Snapshot date: <strong className="text-ink">{d.reportDate}</strong>
              </div>
              <Button
                disabled={me?.readOnly || busy === 'close'}
                onClick={() => void closeDay(d.reportDate)}
              >
                {busy === 'close' ? 'Saving…' : 'Record Daily Reconciliation'}
              </Button>
            </Card>

            <Card>
              <SectionHeading title="Recent Reconciliation Snapshots" />
              {d.runs.length === 0 ? (
                <p className="text-xs text-inksoft">No daily snapshots closed yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] uppercase text-inksoft">
                        <th className="pb-2">Date</th>
                        <th className="pb-2 text-right">UPI</th>
                        <th className="pb-2 text-right">COD Collected</th>
                        <th className="pb-2 text-right">Refunds</th>
                        <th className="pb-2 text-right">Discrepancies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.runs.map((r) => (
                        <tr key={r.id} className="border-b border-border/50 last:border-0">
                          <td className="py-2 font-mono font-semibold">
                            {String(r.reportDate).slice(0, 10)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupees(r.upiCapturedPaise)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupees(r.codCollectedPaise)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupees(r.refundsProcessedPaise)}
                          </td>
                          <td className="py-2 text-right tabular-nums">{r.discrepancyCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}
      </Async>

      <Card>
        <SectionHeading title="Notification Queue & Failures" />
        <Async s={notifs} empty={(d) => d.length === 0} emptyTitle="No notification records yet">
          {(list) => (
            <ul className="divide-y divide-border/60 text-xs">
              {list.map((n) => (
                <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">
                      [{n.channel}] {n.eventKey} — {n.email ?? 'user'}
                    </p>
                    <p className="text-inksoft">{n.message}</p>
                    {n.lastError && <p className="text-[11px] text-critical">{n.lastError}</p>}
                    <p className="text-[10px] text-muted-foreground">
                      Attempts: {n.attempts} · {formatDateTime(n.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={n.status} />
                    {!me?.readOnly &&
                      (n.status === 'FAILED' ||
                        n.status === 'QUEUED' ||
                        n.status === 'SKIPPED') && (
                        <Button
                          variant="ghost"
                          disabled={busy === n.id}
                          className="min-h-7 px-2 py-1 text-[11px]"
                          onClick={() => void retryNotif(n.id)}
                        >
                          Retry
                        </Button>
                      )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Card>
    </div>
  );
}
