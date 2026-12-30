'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  CashRupeeIcon,
  DispatchTruckIcon,
  LocationPinIcon,
  NavigateIcon,
} from '@/components/icons/MedIcons';
import {
  ErrorBanner,
  formatStatusLabel,
  getStatusTone,
  StatusPill,
} from '@/components/common/MedUi';
import { Async, Button, Card, Notice, Skeleton } from '@/components/ui';

interface AssignedDelivery {
  orderId: string;
  fulfilmentId: string;
  status: string;
  paymentMethod?: 'UPI' | 'COD';
  paymentStatus?: string;
  totalPaise?: string;
  allocatedDeliveryFeePaise?: string;
  deliverySubsidyPaise?: string;
  line1: string;
  city: string;
  pincode: string;
}

export default function DeliveryDashboardPage() {
  const me = useMe();
  const isDeliveryPartner = Boolean(me?.roles.includes('DELIVERY_PARTNER'));
  const s = useApi<AssignedDelivery[]>(isDeliveryPartner ? '/delivery/assigned' : null);

  const [err, setErr] = useState('');
  const [proofNotes, setProofNotes] = useState<Record<string, string>>({});
  const [codCollectedMap, setCodCollectedMap] = useState<Record<string, boolean>>({});
  const [busyOrder, setBusyOrder] = useState('');
  const [notice, setNotice] = useState('');

  const updateStep = async (
    orderId: string,
    fulfilmentId: string,
    step: 'pickup' | 'deliver',
    isCodPending = false,
  ) => {
    const proof = proofNotes[fulfilmentId] ?? '';
    const codCollected = isCodPending ? Boolean(codCollectedMap[fulfilmentId]) : undefined;
    if (step === 'deliver' && proof.trim().length < 3) {
      setErr('Enter a delivery proof note before completing this delivery.');
      return;
    }
    if (
      step === 'deliver' &&
      !window.confirm(
        isCodPending && codCollected
          ? 'Record this delivery as completed and mark Cash on Delivery as COLLECTED?'
          : isCodPending
            ? 'Record this delivery as completed while keeping COD payment UNPAID / PENDING?'
            : 'Record this delivery as completed with the proof note provided?',
      )
    ) {
      return;
    }
    setErr('');
    setNotice('');
    setBusyOrder(fulfilmentId);
    try {
      await api(`/delivery/${orderId}/${step}`, {
        method: 'POST',
        body: { fulfilmentId, proofNote: proof || undefined, codCollected },
      });
      setNotice(
        step === 'deliver'
          ? isCodPending && codCollected
            ? 'Fulfilment delivered and COD collection recorded.'
            : 'Fulfilment delivered and proof note recorded.'
          : 'Fulfilment marked as picked up.',
      );
      setProofNotes((current) => ({ ...current, [fulfilmentId]: '' }));
      setCodCollectedMap((current) => ({ ...current, [fulfilmentId]: false }));
      s.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to update delivery status.');
    } finally {
      setBusyOrder('');
    }
  };

  const reportIssue = async (orderId: string, fulfilmentId: string) => {
    const reason = window.prompt('Report delivery attempt issue (e.g. customer unreachable, wrong address):', '');
    if (!reason || reason.trim().length < 3) return;
    setErr('');
    setNotice('');
    setBusyOrder(fulfilmentId);
    try {
      const res = await api<{ attemptCount: number }>(`/delivery/${orderId}/fail`, {
        method: 'POST',
        body: { fulfilmentId, reason: reason.trim() },
      });
      setNotice(`Delivery issue recorded (attempt #${res.attemptCount}). Fulfilment remains open for retry or reassignment.`);
      s.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to record delivery issue.');
    } finally {
      setBusyOrder('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Pine Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md bg-pine p-4 text-white">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-pine">
            <DispatchTruckIcon size={22} />
          </div>
          <div>
            <h1 className="font-headings text-xl font-bold text-white sm:text-2xl">
              Delivery Console
            </h1>
            <p className="text-xs text-white/80">
              Assigned drops with address and status only — patient health data stays private.
            </p>
          </div>
        </div>
        {isDeliveryPartner && s.data && (
          <div className="rounded-xl bg-white/10 px-4 py-2 text-center">
            <div className="font-headings text-xl font-bold tabular-nums text-white">
              {s.data.length}
            </div>
            <div className="text-[11px] text-white/75">Active drops</div>
          </div>
        )}
      </div>

      {me === undefined ? (
        <Skeleton />
      ) : !isDeliveryPartner ? (
        <Card className="space-y-3 py-8 text-center">
          <h2 className="font-headings text-lg font-bold text-ink">
            Delivery partner account required
          </h2>
          <p className="mx-auto max-w-md text-sm text-inksoft">
            Assigned delivery details are available only to an authorized delivery partner account.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link
              href="/login"
              className="rounded-xl bg-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-pine"
            >
              Sign in
            </Link>
            <Link
              href="/demo-accounts"
              className="rounded-xl border border-border bg-white px-5 py-2.5 text-xs font-semibold text-ink hover:bg-mist"
            >
              Demo Accounts
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <Notice>
            Privacy-first dispatch: prescriptions and medicine details are never shown to delivery
            partners. A delivery proof note is required to complete each drop.
          </Notice>
          <ErrorBanner message={err} />
          {notice && (
            <div role="status" className="rounded-xl bg-successbg px-4 py-3 text-sm font-semibold text-success">
              {notice}
            </div>
          )}

          <Async
            s={s}
            empty={(d) => d.length === 0}
            emptyTitle="No deliveries currently assigned"
            emptyHint="Assigned orders will appear here when a pharmacy dispatches them."
          >
            {(drops) => (
              <div className="grid gap-4 md:grid-cols-2">
                {drops.map((drop) => {
                  const fullAddress = `${drop.line1}, ${drop.city} ${drop.pincode}`;
                  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    fullAddress,
                  )}`;
                  const isCod = drop.paymentMethod === 'COD';
                  const isCodPending = isCod && drop.paymentStatus === 'PENDING';

                  return (
                    <Card key={drop.fulfilmentId} className="flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-xs font-bold text-ink">
                              FULFILMENT #{drop.fulfilmentId.slice(0, 8).toUpperCase()}
                            </span>
                            <span className="block font-mono text-[10px] text-inksoft">
                              Order #{drop.orderId.slice(0, 8).toUpperCase()}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isCod ? (
                              <StatusPill tone="warning" label="COD" showDot={false} />
                            ) : (
                              <StatusPill tone="success" label="Prepaid (UPI)" showDot={false} />
                            )}
                            <StatusPill
                              tone={getStatusTone(drop.status)}
                              label={formatStatusLabel(drop.status)}
                            />
                          </div>
                        </div>

                        {drop.allocatedDeliveryFeePaise && (
                          <div className="flex items-center justify-between rounded-md border border-border bg-mist px-3 py-2 text-xs">
                            <span className="font-medium text-inksoft">Your payout for this drop</span>
                            <span className="font-bold tabular-nums text-primary">
                              {rupees(
                                BigInt(drop.allocatedDeliveryFeePaise) +
                                  BigInt(drop.deliverySubsidyPaise ?? '0'),
                              )}
                              {BigInt(drop.deliverySubsidyPaise ?? '0') > 0n
                                ? ` (incl. ${rupees(drop.deliverySubsidyPaise ?? '0')} subsidy)`
                                : ''}
                            </span>
                          </div>
                        )}

                        {isCodPending && drop.totalPaise && (
                          <div className="flex items-center gap-2.5 rounded-xl border border-[#ead88f] bg-rxbg px-3.5 py-2.5 text-xs font-semibold text-rx">
                            <CashRupeeIcon size={16} className="shrink-0" />
                            <span>Collect {rupees(drop.totalPaise)} in cash on delivery</span>
                          </div>
                        )}

                        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background p-3">
                          <LocationPinIcon size={16} className="mt-0.5 shrink-0 text-primary" />
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="font-semibold text-ink">{drop.line1}</p>
                            <p className="text-xs text-inksoft">
                              {drop.city} — PIN {drop.pincode}
                            </p>
                          </div>
                        </div>

                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-primary bg-mist py-2.5 text-xs font-semibold text-primary hover:bg-secondary"
                        >
                          <NavigateIcon size={14} />
                          Open in Google Maps
                        </a>
                      </div>

                      {drop.status === 'READY_FOR_DISPATCH' && (
                        <Button
                          className="w-full"
                          disabled={busyOrder === drop.fulfilmentId}
                          onClick={() => void updateStep(drop.orderId, drop.fulfilmentId, 'pickup')}
                        >
                          {busyOrder === drop.fulfilmentId ? 'Recording pickup…' : 'Confirm Pickup'}
                        </Button>
                      )}

                      {drop.status === 'OUT_FOR_DELIVERY' && (
                        <div className="space-y-2.5 border-t border-border pt-3">
                          <label className="block space-y-1 text-xs font-semibold text-ink">
                            Delivery proof note
                            <input
                              type="text"
                              placeholder="e.g. Handed to customer at main door"
                              value={proofNotes[drop.fulfilmentId] ?? ''}
                              maxLength={300}
                              onChange={(e) =>
                                setProofNotes((current) => ({
                                  ...current,
                                  [drop.fulfilmentId]: e.target.value,
                                }))
                              }
                              className="w-full rounded border border-border px-3 py-2 text-sm font-normal"
                            />
                          </label>
                          {isCodPending && (
                            <label className="flex items-start gap-2 rounded border border-[#ead88f] bg-rxbg/60 p-2.5 text-xs font-semibold text-rx">
                              <input
                                type="checkbox"
                                checked={Boolean(codCollectedMap[drop.fulfilmentId])}
                                onChange={(e) =>
                                  setCodCollectedMap((current) => ({
                                    ...current,
                                    [drop.fulfilmentId]: e.target.checked,
                                  }))
                                }
                                className="mt-0.5 rounded border-border text-primary focus:ring-primary"
                              />
                              <span>
                                Cash collected from customer ({drop.totalPaise ? rupees(drop.totalPaise) : 'COD'})
                              </span>
                            </label>
                          )}
                          <Button
                            className="w-full"
                            disabled={
                              busyOrder === drop.fulfilmentId ||
                              (proofNotes[drop.fulfilmentId] ?? '').trim().length < 3
                            }
                            onClick={() =>
                              void updateStep(drop.orderId, drop.fulfilmentId, 'deliver', isCodPending)
                            }
                          >
                            {busyOrder === drop.fulfilmentId ? 'Completing…' : 'Mark Delivered'}
                          </Button>
                          <Button
                            variant="ghost"
                            className="w-full text-critical hover:bg-criticalbg"
                            disabled={busyOrder === drop.fulfilmentId}
                            onClick={() => void reportIssue(drop.orderId, drop.fulfilmentId)}
                          >
                            Report delivery issue
                          </Button>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </Async>
        </>
      )}
    </div>
  );
}
