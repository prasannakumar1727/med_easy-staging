'use client';
import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  Async,
  Button,
  Card,
  Field,
  MetricCard,
  Notice,
  PageHeading,
  SectionHeading,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { formatDateTime } from '@/components/common/MedUi';

interface DeliveryEarningsResponse {
  policyNote: string;
  summary: {
    completedDeliveries: number;
    totalEarnedPaise: string;
    pendingPayoutPaise: string;
    completedPayoutPaise: string;
  };
  payouts: {
    id: string;
    orderId: string;
    fulfilmentId: string;
    deliveryFeePaise: string;
    subsidyPaise?: string;
    payoutPaise: string;
    adjustmentPaise?: string;
    status: string;
    settlementRef: string | null;
    payoutVpaMasked: string | null;
    settledAt: string | null;
    createdAt: string;
    city: string;
    pincode: string;
  }[];
}

interface PayoutAccount {
  id: string;
  entityType: string;
  accountHolderName: string;
  upiVpaMasked: string | null;
  verificationStatus: string;
  updatedAt: string;
}

export default function DeliveryEarningsPage() {
  const me = useMe();
  const isRider = Boolean(me?.roles.includes('DELIVERY_PARTNER'));
  const earnings = useApi<DeliveryEarningsResponse>(isRider ? '/delivery/earnings' : null);
  const payouts = useApi<PayoutAccount[]>(isRider ? '/payouts/me' : null);

  const [holderName, setHolderName] = useState('');
  const [upiVpa, setUpiVpa] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const savePayout = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setSaving(true);
    try {
      await api('/payouts/me', {
        method: 'PUT',
        body: {
          entityType: 'DELIVERY_PARTNER',
          upiVpa: upiVpa.trim(),
          accountHolderName: holderName.trim(),
        },
      });
      setUpiVpa('');
      setMsg('Delivery payout UPI submitted for admin verification.');
      payouts.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to save payout UPI.');
    } finally {
      setSaving(false);
    }
  };

  const myAccount = payouts.data?.find((a) => a.entityType === 'DELIVERY_PARTNER');

  return (
    <>
      <PageHeading
        title="Delivery Earnings & Payout UPI"
        description="Your personal delivery compensation and payout history. Separate from pharmacy commissions."
      />

      {me === undefined ? (
        <Skeleton />
      ) : !isRider ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-title text-sm font-bold text-ink">Delivery partner account required</p>
          <Link href="/login" className="text-xs font-semibold text-primary underline">
            Sign in
          </Link>
        </Card>
      ) : (
        <>
          <Notice>
            Compensation policy: allocated from the parent order delivery fee across fulfilments
            (plus any explicit platform subsidy). Total allocation never exceeds the parent fee
            unless subsidized. The 5% pharmacy deduction is <strong>never</strong> applied to
            delivery partners.
          </Notice>

          <Async s={earnings}>
            {(data) => (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <MetricCard
                    label="Completed Deliveries"
                    value={data.summary.completedDeliveries}
                  />
                  <MetricCard
                    label="Total Earned"
                    value={rupees(data.summary.totalEarnedPaise)}
                    accent
                  />
                  <MetricCard
                    label="Pending Payout"
                    value={rupees(data.summary.pendingPayoutPaise)}
                  />
                  <MetricCard
                    label="Paid Out"
                    value={rupees(data.summary.completedPayoutPaise)}
                  />
                </div>

                <Card>
                  <SectionHeading title="Completed Delivery Payouts" />
                  {data.payouts.length === 0 ? (
                    <p className="rounded bg-background p-4 text-xs text-inksoft">
                      No completed deliveries recorded yet. Payouts appear here immediately after
                      you mark an assigned order delivered.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[600px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                            <th className="pb-2 font-semibold">Order</th>
                            <th className="pb-2 font-semibold">Zone</th>
                            <th className="pb-2 text-right font-semibold">Delivery Charge</th>
                            <th className="pb-2 text-right font-semibold">Your Payout</th>
                            <th className="pb-2 font-semibold">Status</th>
                            <th className="pb-2 font-semibold">Ref / Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.payouts.map((p) => (
                            <tr key={p.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2.5 font-mono font-semibold text-ink">
                                #{p.orderId.slice(0, 8).toUpperCase()}
                              </td>
                              <td className="py-2.5 text-inksoft">
                                {p.city ?? '—'} {p.pincode ?? ''}
                              </td>
                              <td className="py-2.5 text-right tabular-nums">
                                {rupees(p.deliveryFeePaise)}
                              </td>
                              <td className="py-2.5 text-right font-bold tabular-nums text-primary">
                                {rupees(
                                  BigInt(p.payoutPaise) + BigInt(p.adjustmentPaise ?? '0'),
                                )}
                                {BigInt(p.subsidyPaise ?? '0') > 0n && (
                                  <span className="block text-[10px] font-medium text-inksoft">
                                    incl. {rupees(p.subsidyPaise ?? '0')} subsidy
                                  </span>
                                )}
                                {BigInt(p.adjustmentPaise ?? '0') !== 0n && (
                                  <span className="block text-[10px] font-medium text-critical">
                                    adj {rupees(p.adjustmentPaise ?? '0')}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5">
                                <StatusBadge status={p.status} />
                              </td>
                              <td className="py-2.5 text-[11px] text-inksoft">
                                {p.settlementRef ? (
                                  <span className="font-mono text-ink">{p.settlementRef}</span>
                                ) : (
                                  'Pending'
                                )}
                                <span className="block">{formatDateTime(p.settledAt ?? p.createdAt)}</span>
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
              title="Your Registered Payout UPI"
              detail="Required and verified by admin before payouts can be settled."
              action={myAccount ? <StatusBadge status={myAccount.verificationStatus} /> : undefined}
            />
            {myAccount && (
              <div className="rounded border border-border bg-background p-3 text-xs">
                <span className="font-semibold text-ink">Registered UPI (masked): </span>
                <span className="font-mono font-bold text-primary">
                  {myAccount.upiVpaMasked ?? '—'}
                </span>
                <span className="ml-3 text-inksoft">
                  Updated {formatDateTime(myAccount.updatedAt)}
                </span>
              </div>
            )}
            <form onSubmit={savePayout} className="grid gap-3 sm:grid-cols-3">
              <Field
                label="Full name"
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                required
              />
              <Field
                label="UPI ID (full VPA)"
                value={upiVpa}
                onChange={(e) => setUpiVpa(e.target.value)}
                placeholder="yourname@okicici"
                required
              />
              <div className="flex items-end">
                <Button type="submit" disabled={saving}>
                  {saving ? 'Saving…' : myAccount ? 'Update UPI' : 'Register UPI'}
                </Button>
              </div>
            </form>
            {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
            {msg && <p role="status" className="text-xs font-semibold text-success">{msg}</p>}
          </Card>
        </>
      )}
    </>
  );
}
