'use client';
import { FormEvent, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import {
  Async,
  Button,
  Card,
  Field,
  MetricCard,
  Notice,
  SectionHeading,
  StatusBadge,
} from '@/components/ui';
import { formatDateTime } from '@/components/common/MedUi';

interface EarningsResponse {
  commissionBps: number;
  policyNote: string;
  summary: {
    totalMedicineValuePaise: string;
    totalDeductionPaise: string;
    totalNetEarningsPaise: string;
    pendingSettlementPaise: string;
    completedSettlementPaise: string;
    transactionCount: number;
  };
  transactions: {
    id: string;
    orderId: string;
    fulfilmentId: string;
    pharmacyName: string;
    items: string;
    medicineSubtotalPaise: string;
    commissionBps: number;
    deductionPaise: string;
    netPayablePaise: string;
    adjustmentPaise: string;
    status: string;
    settlementRef: string | null;
    payoutVpaMasked: string | null;
    settledAt: string | null;
    createdAt: string;
  }[];
}

interface PayoutAccount {
  id: string;
  entityType: string;
  entityId: string;
  accountHolderName: string;
  upiVpaMasked: string | null;
  verificationStatus: string;
  verificationNotes: string | null;
  updatedAt: string;
}

interface AuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  actorName: string | null;
  meta: Record<string, unknown> | null;
}

export function EarningsAuditPanel({ enabled }: { enabled: boolean }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');
  const [upiVpa, setUpiVpa] = useState('');
  const [holderName, setHolderName] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const earnings = useApi<EarningsResponse>(enabled ? `/pharmacy/earnings${query}` : null);
  const payouts = useApi<PayoutAccount[]>(enabled ? '/payouts/me' : null);
  const auditLogs = useApi<AuditEvent[]>(enabled ? '/pharmacy/audit' : null);

  if (!enabled) return null;

  const applyFilter = (e: FormEvent) => {
    e.preventDefault();
    const p = new URLSearchParams();
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    setQuery(p.toString() ? `?${p.toString()}` : '');
  };

  const savePayout = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setSaving(true);
    try {
      await api('/payouts/me', {
        method: 'PUT',
        body: {
          entityType: 'PHARMACY',
          upiVpa: upiVpa.trim(),
          accountHolderName: holderName.trim(),
        },
      });
      setUpiVpa('');
      setHolderName('');
      setMsg('Pharmacy payout UPI submitted for admin verification.');
      payouts.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to save payout UPI.');
    } finally {
      setSaving(false);
    }
  };

  const phAccount = payouts.data?.find((a) => a.entityType === 'PHARMACY');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headings text-lg font-bold text-ink">
            Earnings, payouts & audit trail
          </h2>
          <p className="text-xs text-inksoft">
            95% payout on eligible fulfilled medicine subtotal, plus immutable pharmacy-scoped
            audit activity.
          </p>
        </div>
        <a
          href={`/api/v1/pharmacy/earnings/statement.csv${query}`}
          className="inline-flex min-h-9 items-center rounded border border-primary bg-white px-3.5 py-2 text-xs font-semibold text-primary hover:bg-mist"
        >
          Download CSV Statement
        </a>
      </div>

      <Notice>
        Formula: <strong>Medicine Subtotal − 5% Deduction = Net Pharmacy Payout</strong>. Example:
        ₹1,000 medicines + ₹40 delivery → 5% deduction is ₹50, pharmacy earns{' '}
        <strong>₹950.00</strong> (delivery fee excluded).
      </Notice>

      <Async s={earnings}>
        {(data) => (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <MetricCard
                label="Fulfilled Medicine Value"
                value={rupees(data.summary.totalMedicineValuePaise)}
              />
              <MetricCard
                label="5% Deductions"
                value={rupees(data.summary.totalDeductionPaise)}
                detail="Medicine subtotal only"
              />
              <MetricCard
                label="Net Earnings (95%)"
                value={rupees(data.summary.totalNetEarningsPaise)}
                accent
              />
              <MetricCard
                label="Pending Settlement"
                value={rupees(data.summary.pendingSettlementPaise)}
              />
              <MetricCard
                label="Settled"
                value={rupees(data.summary.completedSettlementPaise)}
              />
            </div>

            <Card>
              <form onSubmit={applyFilter} className="flex flex-wrap items-end gap-3">
                <Field
                  label="From date"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
                <Field
                  label="To date"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
                <Button type="submit">Apply filter</Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setFrom('');
                    setTo('');
                    setQuery('');
                  }}
                >
                  Clear
                </Button>
              </form>
            </Card>

            <Card>
              <SectionHeading
                title="Order-wise Settlement Ledger"
                detail={`${data.transactions.length} recorded fulfilment settlement(s)`}
              />
              {data.transactions.length === 0 ? (
                <p className="rounded bg-background p-4 text-xs text-inksoft">
                  No completed deliveries have accrued pharmacy settlements yet. Settlements record
                  automatically when an order is marked delivered.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                        <th className="pb-2 pr-3 font-semibold">Order</th>
                        <th className="px-3 pb-2 font-semibold">Fulfilled Items</th>
                        <th className="px-3 pb-2 text-right font-semibold">Medicine Subtotal</th>
                        <th className="px-3 pb-2 text-right font-semibold">5% Deduction</th>
                        <th className="px-3 pb-2 text-right font-semibold">Net Payable (95%)</th>
                        <th className="px-3 pb-2 font-semibold">Status</th>
                        <th className="pb-2 pl-3 font-semibold">Ref / Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.transactions.map((t) => (
                        <tr key={t.id} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5 pr-3 font-mono font-semibold text-ink">
                            #{t.orderId.slice(0, 8).toUpperCase()}
                          </td>
                          <td className="max-w-xs truncate px-3 py-2.5 text-inksoft">
                            {t.items || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {rupees(t.medicineSubtotalPaise)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-critical">
                            −{rupees(t.deductionPaise)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold tabular-nums text-primary">
                            {rupees(BigInt(t.netPayablePaise) + BigInt(t.adjustmentPaise))}
                            {BigInt(t.adjustmentPaise) !== 0n && (
                              <span className="block text-[10px] font-medium text-critical">
                                adj {rupees(t.adjustmentPaise)}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <StatusBadge status={t.status} />
                          </td>
                          <td className="py-2.5 pl-3 text-[11px] text-inksoft">
                            {t.settlementRef ? (
                              <span className="font-mono text-ink">{t.settlementRef}</span>
                            ) : (
                              'Pending'
                            )}
                            <span className="block">{formatDateTime(t.settledAt ?? t.createdAt)}</span>
                          </td>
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

      <Card className="space-y-4">
        <SectionHeading
          title="Payout UPI Destination"
          detail="Admin verification is required before settlements can be paid out. Full VPAs are never exposed publicly."
          action={phAccount ? <StatusBadge status={phAccount.verificationStatus} /> : undefined}
        />
        {phAccount && (
          <div className="rounded border border-border bg-background p-3 text-xs">
            <span className="font-semibold text-ink">Registered UPI (masked): </span>
            <span className="font-mono font-bold text-primary">
              {phAccount.upiVpaMasked ?? '—'}
            </span>
            <span className="ml-3 text-inksoft">
              Holder: {phAccount.accountHolderName} · Updated {formatDateTime(phAccount.updatedAt)}
            </span>
          </div>
        )}
        <form onSubmit={savePayout} className="grid gap-3 sm:grid-cols-3">
          <Field
            label="Account holder name"
            value={holderName}
            onChange={(e) => setHolderName(e.target.value)}
            placeholder="Registered pharmacy / owner name"
            required
          />
          <Field
            label="Receiving UPI ID (full VPA)"
            value={upiVpa}
            onChange={(e) => setUpiVpa(e.target.value)}
            placeholder="pharmacyname@okicici"
            required
          />
          <div className="flex items-end">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : phAccount ? 'Update Payout UPI' : 'Register Payout UPI'}
            </Button>
          </div>
        </form>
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
      </Card>

      <Card className="space-y-3">
        <SectionHeading
          title="Pharmacy audit trail"
          detail="Immutable activity log covering orders, inventory adjustments, batch recalls, prescriptions, listings, and profile updates."
          action={
            <Button variant="ghost" onClick={() => auditLogs.reload()}>
              Refresh log
            </Button>
          }
        />
        <Async
          s={auditLogs}
          empty={(rows) => rows.length === 0}
          emptyTitle="No pharmacy audit events recorded yet"
          emptyHint="Actions on batches, prescriptions, listings, and settings will appear here."
        >
          {(rows) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                    <th className="pb-2 font-semibold">Time</th>
                    <th className="pb-2 font-semibold">Action</th>
                    <th className="pb-2 font-semibold">Entity</th>
                    <th className="pb-2 font-semibold">Actor</th>
                    <th className="pb-2 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((ev) => (
                    <tr key={ev.id} className="border-b border-border/60 last:border-0">
                      <td className="py-2 whitespace-nowrap text-inksoft">
                        {formatDateTime(ev.createdAt)}
                      </td>
                      <td className="py-2 font-mono font-semibold text-ink">{ev.action}</td>
                      <td className="py-2 text-inksoft">
                        {ev.entityType}
                        {ev.entityId ? ` · ${ev.entityId.slice(0, 8)}` : ''}
                      </td>
                      <td className="py-2 text-ink">{ev.actorName ?? 'System'}</td>
                      <td className="py-2 font-mono text-[11px] text-inksoft">
                        {ev.meta ? JSON.stringify(ev.meta) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
    </div>
  );
}
