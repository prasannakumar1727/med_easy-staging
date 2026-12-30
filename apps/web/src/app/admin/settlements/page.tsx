'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  Async,
  Badge,
  Button,
  Card,
  Notice,
  PageHeading,
  SectionHeading,
  Skeleton,
  StatusBadge,
} from '@/components/ui';
import { formatDateTime } from '@/components/common/MedUi';

interface AdminSettlementsData {
  pharmacy: {
    id: string;
    orderId: string;
    pharmacyName: string;
    medicineSubtotalPaise: string;
    deductionPaise: string;
    netPayablePaise: string;
    status: string;
    settlementRef: string | null;
    payoutVpaMasked: string | null;
    settledAt: string | null;
    createdAt: string;
  }[];
  delivery: {
    id: string;
    orderId: string;
    partnerName: string;
    deliveryFeePaise: string;
    payoutPaise: string;
    status: string;
    settlementRef: string | null;
    payoutVpaMasked: string | null;
    settledAt: string | null;
    createdAt: string;
  }[];
  payoutAccounts: {
    id: string;
    entityType: string;
    entityId: string;
    accountHolderName: string;
    upiVpaMasked: string | null;
    verificationStatus: string;
    verificationNotes: string | null;
    verifiedAt: string | null;
    updatedAt: string;
  }[];
}

interface OnboardingData {
  pharmacies: {
    id: string;
    pharmacyName: string;
    ownerName: string;
    email: string;
    city: string;
    pincode: string;
    licenseNumber: string;
    upiVpaMasked: string | null;
    status: string;
    createdAt: string;
  }[];
  delivery: {
    id: string;
    fullName: string;
    email: string;
    city: string;
    vehicleType: string;
    upiVpaMasked: string | null;
    status: string;
    createdAt: string;
  }[];
}

export default function AdminSettlementsPage() {
  const me = useMe();
  const isAdmin = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const readOnly = Boolean(me?.readOnly);
  const canSettle = !readOnly && Boolean(me?.roles.includes('PLATFORM_ADMIN'));

  const data = useApi<AdminSettlementsData>(isAdmin ? '/admin/settlements' : null);
  const onboarding = useApi<OnboardingData>(isAdmin ? '/admin/onboarding' : null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const verifyAccount = async (id: string, decision: 'VERIFIED' | 'REJECTED') => {
    setErr('');
    setMsg('');
    setBusyId(id);
    try {
      await api(`/admin/payout-accounts/${id}/verify`, {
        method: 'POST',
        body: { decision },
      });
      setMsg(`Payout UPI account marked ${decision.toLowerCase()}.`);
      data.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to verify payout account.');
    } finally {
      setBusyId('');
    }
  };

  const settle = async (kind: 'pharmacy' | 'delivery', id: string) => {
    const ref = (refs[id] ?? '').trim();
    if (ref.length < 4) {
      setErr('Enter the external bank/UTR payout reference (minimum 4 characters) before settling.');
      return;
    }
    setErr('');
    setMsg('');
    setBusyId(id);
    try {
      await api(`/admin/settlements/${kind}/${id}/settle`, {
        method: 'POST',
        body: { settlementRef: ref },
      });
      setMsg(`Settlement recorded with reference ${ref}.`);
      setRefs((prev) => ({ ...prev, [id]: '' }));
      data.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to complete settlement.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <>
      <PageHeading
        title="Settlements, Payout Verification & Onboarding"
        description="Verify pharmacy and delivery partner UPI destinations before recording settlements with an external bank/UTR reference."
      />

      {me === undefined ? (
        <Skeleton />
      ) : !isAdmin ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-title text-sm font-bold text-ink">Admin account required</p>
          <Link href="/login" className="text-xs font-semibold text-primary underline">
            Sign in
          </Link>
        </Card>
      ) : (
        <div className="space-y-4">
          <Notice>
            Settlements require a <strong>verified payout UPI</strong> and an explicit external
            bank/UTR reference. Clicking settle records a completed external transfer — it does not
            initiate fake automated payouts.
          </Notice>
          {readOnly && (
            <Notice>
              Read-only demo: you can view synthetic demo records. Verifying UPI accounts and
              recording payouts need a full administrator account. An empty list means no demo
              record of that kind exists yet.
            </Notice>
          )}
          {err && <p role="alert" className="rounded border border-[#f0c7c5] bg-criticalbg p-3 text-xs font-medium text-critical">{err}</p>}
          {msg && <p role="status" className="rounded border border-[#bde2c8] bg-successbg p-3 text-xs font-semibold text-success">{msg}</p>}

          <Async s={data}>
            {(d) => (
              <>
                {/* 1. Payout UPI Verification */}
                <Card>
                  <SectionHeading title="Payout UPI Verification Queue" />
                  {d.payoutAccounts.length === 0 ? (
                    <p className="text-xs text-inksoft">No payout UPI accounts registered yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                            <th className="pb-2 font-semibold">Entity</th>
                            <th className="pb-2 font-semibold">Account Holder</th>
                            <th className="pb-2 font-semibold">Masked UPI</th>
                            <th className="pb-2 font-semibold">Status</th>
                            <th className="pb-2 text-right font-semibold">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.payoutAccounts.map((acc) => (
                            <tr key={acc.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2.5"><Badge>{acc.entityType}</Badge></td>
                              <td className="py-2.5 font-semibold text-ink">{acc.accountHolderName}</td>
                              <td className="py-2.5 font-mono text-ink">{acc.upiVpaMasked ?? '—'}</td>
                              <td className="py-2.5"><StatusBadge status={acc.verificationStatus} /></td>
                              <td className="py-2.5 text-right">
                                {acc.verificationStatus === 'PENDING_VERIFICATION' && readOnly ? (
                                  <span className="text-[11px] text-inksoft">View only</span>
                                ) : acc.verificationStatus === 'PENDING_VERIFICATION' ? (
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      disabled={busyId === acc.id}
                                      onClick={() => void verifyAccount(acc.id, 'VERIFIED')}
                                    >
                                      Verify
                                    </Button>
                                    <Button
                                      variant="danger"
                                      disabled={busyId === acc.id}
                                      onClick={() => void verifyAccount(acc.id, 'REJECTED')}
                                    >
                                      Reject
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-inksoft">
                                    {formatDateTime(acc.verifiedAt ?? acc.updatedAt)}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                {/* 2. Pharmacy Settlements */}
                <Card>
                  <SectionHeading
                    title="Pharmacy Settlements (95% of Medicine Subtotal)"
                    detail="5% deduction excludes customer delivery charges."
                  />
                  {d.pharmacy.length === 0 ? (
                    <p className="text-xs text-inksoft">No pharmacy settlements accrued yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                            <th className="pb-2 font-semibold">Order</th>
                            <th className="pb-2 font-semibold">Pharmacy</th>
                            <th className="pb-2 text-right font-semibold">Med Subtotal</th>
                            <th className="pb-2 text-right font-semibold">5%</th>
                            <th className="pb-2 text-right font-semibold">Net (95%)</th>
                            <th className="pb-2 font-semibold">Status</th>
                            <th className="pb-2 text-right font-semibold">Record Payout</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.pharmacy.map((s) => (
                            <tr key={s.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2.5 font-mono">#{s.orderId.slice(0, 8).toUpperCase()}</td>
                              <td className="py-2.5 font-semibold text-ink">{s.pharmacyName}</td>
                              <td className="py-2.5 text-right tabular-nums">{rupees(s.medicineSubtotalPaise)}</td>
                              <td className="py-2.5 text-right tabular-nums text-critical">−{rupees(s.deductionPaise)}</td>
                              <td className="py-2.5 text-right font-bold tabular-nums text-primary">{rupees(s.netPayablePaise)}</td>
                              <td className="py-2.5"><StatusBadge status={s.status} /></td>
                              <td className="py-2.5 text-right">
                                {s.status !== 'SETTLED' && canSettle ? (
                                  <div className="flex justify-end gap-1.5">
                                    <input
                                      type="text"
                                      placeholder="UTR / Ref"
                                      value={refs[s.id] ?? ''}
                                      onChange={(e) => setRefs((prev) => ({ ...prev, [s.id]: e.target.value }))}
                                      className="w-32 rounded border border-border px-2 py-1 text-xs"
                                    />
                                    <Button disabled={busyId === s.id} onClick={() => void settle('pharmacy', s.id)}>
                                      Settle
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="font-mono text-[11px] text-inksoft">
                                    {s.settlementRef ?? '—'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                {/* 3. Delivery Settlements */}
                <Card>
                  <SectionHeading
                    title="Delivery Partner Payouts"
                    detail="100% of customer delivery charge (no 5% pharmacy deduction)."
                  />
                  {d.delivery.length === 0 ? (
                    <p className="text-xs text-inksoft">No delivery partner payouts accrued yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-inksoft">
                            <th className="pb-2 font-semibold">Order</th>
                            <th className="pb-2 font-semibold">Partner</th>
                            <th className="pb-2 text-right font-semibold">Payout</th>
                            <th className="pb-2 font-semibold">Status</th>
                            <th className="pb-2 text-right font-semibold">Record Payout</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.delivery.map((s) => (
                            <tr key={s.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2.5 font-mono">#{s.orderId.slice(0, 8).toUpperCase()}</td>
                              <td className="py-2.5 font-semibold text-ink">{s.partnerName}</td>
                              <td className="py-2.5 text-right font-bold tabular-nums text-primary">{rupees(s.payoutPaise)}</td>
                              <td className="py-2.5"><StatusBadge status={s.status} /></td>
                              <td className="py-2.5 text-right">
                                {s.status !== 'SETTLED' && canSettle ? (
                                  <div className="flex justify-end gap-1.5">
                                    <input
                                      type="text"
                                      placeholder="UTR / Ref"
                                      value={refs[s.id] ?? ''}
                                      onChange={(e) => setRefs((prev) => ({ ...prev, [s.id]: e.target.value }))}
                                      className="w-32 rounded border border-border px-2 py-1 text-xs"
                                    />
                                    <Button disabled={busyId === s.id} onClick={() => void settle('delivery', s.id)}>
                                      Settle
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="font-mono text-[11px] text-inksoft">
                                    {s.settlementRef ?? '—'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </>
            )}
          </Async>

          {/* 4. Onboarding Applications */}
          <Card>
            <SectionHeading title="Recent Onboarding Applications" />
            <Async s={onboarding}>
              {(ob) => (
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-inksoft">
                      Pharmacies ({ob.pharmacies.length})
                    </h3>
                    {ob.pharmacies.length === 0 ? (
                      <p className="text-xs text-inksoft">No pharmacy applications yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {ob.pharmacies.map((p) => (
                          <li key={p.id} className="rounded border border-border bg-background p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-ink">{p.pharmacyName}</span>
                              <StatusBadge status={p.status} />
                            </div>
                            <p className="mt-0.5 text-inksoft">
                              {p.ownerName} · Lic: {p.licenseNumber} · UPI: {p.upiVpaMasked ?? '—'}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-inksoft">
                      Delivery Partners ({ob.delivery.length})
                    </h3>
                    {ob.delivery.length === 0 ? (
                      <p className="text-xs text-inksoft">No delivery partner applications yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {ob.delivery.map((r) => (
                          <li key={r.id} className="rounded border border-border bg-background p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-ink">{r.fullName}</span>
                              <StatusBadge status={r.status} />
                            </div>
                            <p className="mt-0.5 text-inksoft">
                              {r.city} · {r.vehicleType} · UPI: {r.upiVpaMasked ?? '—'}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </Async>
          </Card>
        </div>
      )}
    </>
  );
}
