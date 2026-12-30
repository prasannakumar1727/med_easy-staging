/* eslint-disable @next/next/no-img-element -- authenticated same-origin QR & proof preview stays compatible with nonce CSP */
'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  BackArrowIcon,
  CashRupeeIcon,
  CheckIcon,
  ShieldCheckIcon,
  UploadIcon,
  UpiPhoneIcon,
} from '@/components/icons/MedIcons';
import {
  ErrorBanner,
  formatDateTime,
  formatStatusLabel,
  getStatusTone,
  StatusPill,
} from '@/components/common/MedUi';
import { Async, Button, Card, Notice, Skeleton } from '@/components/ui';

interface PaymentProofSummary {
  id: string;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  mimeType: string;
  reviewNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

interface FulfilmentItemDetail {
  itemId: string;
  medicineName: string;
  quantity: number;
  totalPaise: string;
  itemStatus?: 'ACTIVE' | 'CANCELLED' | 'UNAVAILABLE' | 'REASSIGNED';
  refundedPaise?: string;
}

interface OrderDetail {
  id: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: 'UPI' | 'COD';
  paymentProvider: string | null;
  paymentProviderRef?: string | null;
  isSplitOrder?: boolean;
  upi?: {
    configured: boolean;
    payeeName: string;
    vpaError: string | null;
    provider: string;
  };
  paymentProof?: PaymentProofSummary | null;
  fulfilments?: {
    fulfilmentId: string;
    status: string;
    medicineSubtotalPaise: string;
    allocatedDeliveryFeePaise?: string;
    unavailableReason?: string | null;
    rejectionReason?: string | null;
    reassignedFromPharmacyId?: string | null;
    pharmacyName: string;
    city: string;
    pincode: string;
    deliveryStatus: string | null;
    items: FulfilmentItemDetail[];
  }[];
  reassignments?: {
    outcome: 'REASSIGNED' | 'UNAVAILABLE';
    reason: string | null;
    createdAt: string;
    fromPharmacyName: string;
    toPharmacyName: string | null;
  }[];
  refunds?: {
    id: string;
    fulfilmentId: string | null;
    orderItemId: string | null;
    refundType: 'FULL' | 'FULFILMENT' | 'ITEM';
    amountPaise: string;
    deliveryRefundPaise: string;
    status: string;
    reason: string;
    createdAt: string;
    processedAt: string | null;
  }[];
  demoPaymentSimulationAllowed: boolean;
  prescriptionStatus: string | null;
  prescriptionReviewReason: string | null;
  subtotalPaise: string;
  deliveryFeePaise: string;
  totalPaise: string;
  items: {
    itemId?: string;
    fulfilmentId?: string;
    medicineName: string;
    quantity: number;
    totalPaise: string;
    itemStatus?: string;
    refundedPaise?: string;
  }[];
  events: { toStatus: string; createdAt: string }[];
}

const CANCELLABLE_FULFILMENT_STATES = new Set([
  'PENDING',
  'AWAITING_PRESCRIPTION_REVIEW',
  'AWAITING_PHARMACY',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_DISPATCH',
]);

const PROGRESS_STEPS = [
  { key: 'PENDING_PAYMENT', label: 'Placed' },
  { key: 'AWAITING_PHARMACY', label: 'Confirmed' },
  { key: 'PREPARING', label: 'Packing' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

function getStepIndex(status: string) {
  if (status === 'DELIVERED') return 4;
  if (status === 'OUT_FOR_DELIVERY') return 3;
  if (['ACCEPTED', 'PREPARING', 'READY_FOR_DISPATCH'].includes(status)) return 2;
  if (['AWAITING_PHARMACY', 'AWAITING_PRESCRIPTION_REVIEW'].includes(status)) return 1;
  if (['CANCELLED', 'REJECTED', 'FAILED'].includes(status)) return -1;
  return 0;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const s = useApi<OrderDetail>(isCustomer ? `/orders/${id}` : null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleFileChange = (file: File | null) => {
    setErr('');
    if (!file) {
      setProofFile(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErr('Screenshot must be under 5 MB.');
      return;
    }
    if (!['image/png', 'image/jpeg', 'application/pdf'].includes(file.type)) {
      setErr('Upload a PNG, JPEG, or PDF payment screenshot.');
      return;
    }
    setProofFile(file);
  };

  const handleUploadProof = async (orderId: string) => {
    if (!proofFile) return;
    setErr('');
    setInfo('');
    setUploadingProof(true);
    try {
      const contentBase64 = await fileToBase64(proofFile);
      await api(`/orders/${orderId}/payment-proof`, {
        method: 'POST',
        body: { contentBase64 },
      });
      setProofFile(null);
      setInfo(
        'Payment screenshot uploaded. A pharmacist will verify it before the order is marked paid.',
      );
      s.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to upload payment screenshot.');
    } finally {
      setUploadingProof(false);
    }
  };

  const cancelFulfilment = async (orderId: string, fulfilmentId: string) => {
    if (!window.confirm('Cancel this pharmacy fulfilment? Other fulfilments on your order will remain active.')) return;
    setErr('');
    setInfo('');
    setBusy(true);
    try {
      const res = await api<{ refundAmountPaise?: string; refundId?: string | null }>(
        `/orders/${orderId}/fulfilments/${fulfilmentId}/cancel`,
        { method: 'POST', body: { reason: 'Customer cancelled fulfilment' } },
      );
      setInfo(
        res.refundId
          ? `Fulfilment cancelled. Refund request of ${rupees(res.refundAmountPaise ?? '0')} queued for admin approval.`
          : 'Fulfilment cancelled and reserved stock released.',
      );
      s.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to cancel this fulfilment.');
    } finally {
      setBusy(false);
    }
  };

  const cancelItem = async (orderId: string, itemId: string, medicineName: string) => {
    if (!window.confirm(`Cancel "${medicineName}" from this order?`)) return;
    setErr('');
    setInfo('');
    setBusy(true);
    try {
      const res = await api<{ refundAmountPaise?: string; refundId?: string | null }>(
        `/orders/${orderId}/items/${itemId}/cancel`,
        { method: 'POST', body: { reason: 'Customer cancelled item' } },
      );
      setInfo(
        res.refundId
          ? `${medicineName} cancelled. Refund request of ${rupees(res.refundAmountPaise ?? '0')} queued for admin approval.`
          : `${medicineName} cancelled and stock released.`,
      );
      s.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to cancel this item.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Link
          href="/orders"
          aria-label="Back to orders"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-white text-ink hover:bg-mist"
        >
          <BackArrowIcon size={16} />
        </Link>
        <div>
          <h1 className="font-headings text-xl font-bold text-ink sm:text-2xl">
            Order #{id.slice(0, 8).toUpperCase()}
          </h1>
          <p className="text-xs text-inksoft">Live status from pharmacy &amp; delivery partner</p>
        </div>
      </div>

      {me === undefined ? (
        <Skeleton />
      ) : !isCustomer ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Customer account required</p>
          <p className="text-sm text-inksoft">Order details are private to the ordering customer.</p>
          <Link href="/demo-accounts" className="inline-block text-sm font-semibold text-primary underline">
            Choose a customer demo account
          </Link>
        </Card>
      ) : (
        <Async s={s}>
          {(o) => {
            const method = o.paymentMethod ?? (o.paymentProvider === 'cod' ? 'COD' : 'UPI');
            const isCod = method === 'COD';
            const stepIdx = getStepIndex(o.status);
            const hasNonCancellableFulfilment = Boolean(
              o.fulfilments?.some((f) =>
                ['OUT_FOR_DELIVERY', 'DELIVERED'].includes(f.status),
              ),
            );
            const canCancel =
              !hasNonCancellableFulfilment &&
              [
                'PENDING_PAYMENT',
                'AWAITING_PRESCRIPTION_REVIEW',
                'AWAITING_PHARMACY',
                'ACCEPTED',
                'PREPARING',
                'READY_FOR_DISPATCH',
              ].includes(o.status);

            const paymentLabel =
              isCod && o.paymentStatus === 'PENDING'
                ? 'Pay on delivery'
                : o.paymentProof?.status === 'PENDING_VERIFICATION' && o.paymentStatus !== 'PAID'
                  ? 'Awaiting pharmacist check'
                  : formatStatusLabel(o.paymentStatus);

            const proof = o.paymentProof;
            const canUploadProof =
              !isCod &&
              o.status === 'PENDING_PAYMENT' &&
              (!proof || proof.status === 'REJECTED');

            return (
              <div className="space-y-4">
                <ErrorBanner message={err} />
                {info && (
                  <div
                    role="status"
                    className="rounded-xl bg-successbg px-4 py-3 text-sm font-semibold text-success"
                  >
                    {info}
                  </div>
                )}

                {/* Progress Bar Card */}
                <Card className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={getStatusTone(o.status)} label={formatStatusLabel(o.status)} />
                      <StatusPill
                        tone={isCod ? 'info' : 'pending'}
                        label={isCod ? 'Cash on Delivery' : 'UPI QR'}
                        showDot={false}
                      />
                      <StatusPill
                        tone={getStatusTone(o.paymentStatus)}
                        label={`Payment: ${paymentLabel}`}
                        showDot={false}
                      />
                    </div>
                    <span className="font-headings text-lg font-bold tabular-nums text-primary">
                      {rupees(o.totalPaise)}
                    </span>
                  </div>

                  {stepIdx >= 0 && (
                    <div className="pt-2">
                      <div className="flex items-center">
                        {PROGRESS_STEPS.map((st, idx) => (
                          <div
                            key={st.key}
                            className={`flex items-center ${idx < PROGRESS_STEPS.length - 1 ? 'flex-1' : ''}`}
                          >
                            <div
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                idx <= stepIdx
                                  ? 'bg-primary text-white'
                                  : 'border border-border bg-white text-muted-foreground'
                              }`}
                            >
                              {idx < stepIdx ? <CheckIcon size={12} /> : idx + 1}
                            </div>
                            {idx < PROGRESS_STEPS.length - 1 && (
                              <div className={`h-0.5 flex-1 ${idx < stepIdx ? 'bg-primary' : 'bg-border'}`} />
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-inksoft">
                        {PROGRESS_STEPS.map((st) => (
                          <span key={st.key}>{st.label}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>

                {/* Cash on Delivery Info Card */}
                {isCod && (
                  <Card className="flex items-start gap-3 border-border bg-white">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mist text-primary">
                      <CashRupeeIcon size={20} />
                    </div>
                    <div className="space-y-1 text-sm">
                      <h2 className="font-headings text-base font-bold text-ink">
                        {o.paymentStatus === 'PAID'
                          ? 'Cash on Delivery — Collected'
                          : 'Cash on Delivery — Pay on Handover'}
                      </h2>
                      <p className="text-xs text-inksoft">
                        {o.paymentStatus === 'PAID'
                          ? `Payment of ${rupees(o.totalPaise)} was confirmed collected upon delivery.`
                          : `Please keep ${rupees(o.totalPaise)} ready in cash. This order remains unpaid until the delivery partner confirms collection.`}
                      </p>
                    </div>
                  </Card>
                )}

                {/* UPI Server-Generated QR + Payment Screenshot Upload */}
                {!isCod && o.status === 'PENDING_PAYMENT' && (
                  <Card className="space-y-5 border-primary/40">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mist text-primary">
                          <UpiPhoneIcon size={20} />
                        </div>
                        <div>
                          <h2 className="font-headings text-base font-bold text-ink">
                            Scan QR to pay {rupees(o.totalPaise)}
                          </h2>
                          <p className="text-xs text-inksoft">
                            Open GPay, PhonePe, Paytm or any UPI app and scan this code. The exact
                            order amount is locked server-side.
                          </p>
                        </div>
                      </div>
                      <StatusPill
                        tone={getStatusTone(o.paymentStatus)}
                        label={paymentLabel}
                      />
                    </div>

                    {/* QR Display (No raw VPA exposed on the frontend!) */}
                    {o.upi?.configured ? (
                      <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-background p-5 text-center">
                        <div className="overflow-hidden rounded-xl border border-border bg-white p-3">
                          <img
                            src={`/api/v1/orders/${o.id}/payment-qr?t=${encodeURIComponent(o.paymentStatus)}`}
                            alt={`UPI payment QR code for ${rupees(o.totalPaise)}`}
                            width={240}
                            height={240}
                            className="h-60 w-60 object-contain"
                          />
                        </div>
                        <div>
                          <p className="font-headings text-lg font-bold tabular-nums text-pine">
                            {rupees(o.totalPaise)}
                          </p>
                          <p className="text-xs text-inksoft">
                            Pay to <strong>{o.upi.payeeName}</strong> · Order #
                            {o.id.slice(0, 8).toUpperCase()}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <Notice>
                        <strong>UPI QR unavailable:</strong>{' '}
                        {o.upi?.vpaError ||
                          'A complete receiving UPI address must be configured on the server before generating a QR code.'}
                      </Notice>
                    )}

                    {/* Step 2: Upload Payment Screenshot for Pharmacist Verification */}
                    <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-headings text-sm font-bold text-ink">
                            Upload Payment Screenshot
                          </h3>
                          <p className="text-xs text-inksoft">
                            After paying, attach your UPI confirmation screenshot so a pharmacist
                            can verify receipt before packing.
                          </p>
                        </div>
                        {proof && (
                          <StatusPill
                            tone={
                              proof.status === 'APPROVED'
                                ? 'success'
                                : proof.status === 'REJECTED'
                                  ? 'critical'
                                  : 'warning'
                            }
                            label={
                              proof.status === 'PENDING_VERIFICATION'
                                ? 'Under pharmacist review'
                                : formatStatusLabel(proof.status)
                            }
                          />
                        )}
                      </div>

                      {proof?.status === 'PENDING_VERIFICATION' && (
                        <div className="rounded-xl border border-[#ead88f] bg-rxbg/60 p-3 text-xs text-rx">
                          Screenshot submitted on {formatDateTime(proof.createdAt)}. Payment is{' '}
                          <strong>not</strong> marked paid yet — the pharmacist will verify it
                          shortly.
                        </div>
                      )}

                      {proof?.status === 'REJECTED' && (
                        <div className="rounded-xl border border-[#f0c7c5] bg-criticalbg p-3 text-xs text-critical">
                          Previous screenshot was rejected
                          {proof.reviewNotes ? `: ${proof.reviewNotes}` : '.'} Please upload a clear
                          payment confirmation screenshot.
                        </div>
                      )}

                      {canUploadProof && (
                        <div className="space-y-3">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/png,image/jpeg,application/pdf"
                            className="hidden"
                            onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                          />
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 bg-mist/60 px-4 py-4 text-xs font-semibold text-ink hover:bg-mist"
                          >
                            <UploadIcon size={16} className="text-primary" />
                            <span>
                              {proofFile
                                ? `${proofFile.name} (${(proofFile.size / 1024).toFixed(0)} KB)`
                                : 'Choose PNG, JPEG, or PDF screenshot (max 5 MB)'}
                            </span>
                          </button>
                          <Button
                            className="w-full"
                            disabled={!proofFile || uploadingProof}
                            onClick={() => void handleUploadProof(o.id)}
                          >
                            {uploadingProof
                              ? 'Uploading securely…'
                              : 'Submit Screenshot for Pharmacist Check'}
                          </Button>
                        </div>
                      )}

                      <p className="text-[11px] text-muted-foreground">
                        Uploading a screenshot does not automatically mark your order paid. A
                        licensed pharmacist or pharmacy staff member verifies every payment before
                        fulfilment starts.
                      </p>
                    </div>
                  </Card>
                )}

                {/* Verified Payment Proof badge after approval */}
                {!isCod && o.status !== 'PENDING_PAYMENT' && o.paymentProof?.status === 'APPROVED' && (
                  <Card className="flex items-center gap-3 border-[#bde2c8] bg-successbg/60">
                    <ShieldCheckIcon size={18} className="shrink-0 text-success" />
                    <p className="text-xs font-semibold text-success">
                      Payment screenshot verified by pharmacist on{' '}
                      {formatDateTime(o.paymentProof.reviewedAt)}.
                    </p>
                  </Card>
                )}

                {/* Failed UPI Payment Retry Notice */}
                {!isCod && o.status === 'FAILED' && (
                  <Card className="space-y-3 border-[#f0c7c5] bg-criticalbg/60">
                    <h2 className="font-headings text-base font-bold text-critical">
                      Payment Failed
                    </h2>
                    <p className="text-xs text-inksoft">
                      Your UPI payment was not confirmed. No amount was captured for this order, and
                      reserved stock has been released. Place a new order to try again.
                    </p>
                    <Link
                      href="/"
                      className="inline-flex rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-pine"
                    >
                      Browse Store to Reorder
                    </Link>
                  </Card>
                )}

                {o.fulfilments && o.fulfilments.length > 0 && (
                  <Card className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-title text-sm font-bold text-ink">
                        {o.fulfilments.length > 1
                          ? `Split Fulfilment (${o.fulfilments.length} Pharmacies)`
                          : 'Fulfilling Pharmacy'}
                      </h2>
                      <StatusPill
                        tone={o.fulfilments.length > 1 ? 'info' : 'pending'}
                        label={o.fulfilments.length > 1 ? 'Consolidated Order' : 'Single Pharmacy'}
                        showDot={false}
                      />
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      {o.fulfilments.map((f) => {
                        const fCancellable = CANCELLABLE_FULFILMENT_STATES.has(f.status);
                        return (
                          <div
                            key={f.fulfilmentId}
                            className="space-y-2.5 rounded-md border border-border bg-background p-3 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-ink">{f.pharmacyName}</p>
                                <p className="text-inksoft">
                                  {f.city} · PIN {f.pincode}
                                  {f.deliveryStatus ? ` · Delivery: ${formatStatusLabel(f.deliveryStatus)}` : ''}
                                </p>
                              </div>
                              <StatusPill
                                tone={getStatusTone(f.status)}
                                label={formatStatusLabel(f.status)}
                              />
                            </div>

                            {f.reassignedFromPharmacyId && (
                              <p className="rounded border border-border bg-mist px-2 py-1 text-[11px] text-primary">
                                Reassigned from another pharmacy after rejection.
                              </p>
                            )}

                            {f.status === 'UNAVAILABLE' && f.unavailableReason && (
                              <p className="rounded border border-[#f0c7c5] bg-criticalbg px-2.5 py-1.5 text-[11px] text-critical">
                                Unavailable: {f.unavailableReason}
                              </p>
                            )}

                            <ul className="space-y-1.5 border-t border-border/60 pt-2">
                              {f.items.map((it, idx) => {
                                const itemStatus = it.itemStatus ?? 'ACTIVE';
                                const itemCancellable = fCancellable && itemStatus === 'ACTIVE' && Boolean(it.itemId);
                                const refunded = BigInt(it.refundedPaise ?? '0');
                                return (
                                  <li
                                    key={it.itemId ?? idx}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                      <span
                                        className={
                                          itemStatus === 'CANCELLED' || itemStatus === 'UNAVAILABLE'
                                            ? 'line-through text-inksoft'
                                            : 'text-ink'
                                        }
                                      >
                                        {it.quantity}× {it.medicineName}
                                      </span>
                                      {itemStatus !== 'ACTIVE' && (
                                        <StatusPill
                                          tone={itemStatus === 'UNAVAILABLE' ? 'critical' : 'warning'}
                                          label={formatStatusLabel(itemStatus)}
                                          showDot={false}
                                        />
                                      )}
                                      {refunded > 0n && (
                                        <span className="text-[10px] font-semibold text-primary">
                                          Refunded {rupees(refunded)}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className="tabular-nums font-semibold">
                                        {rupees(it.totalPaise)}
                                      </span>
                                      {itemCancellable && it.itemId && (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void cancelItem(o.id, it.itemId, it.medicineName)}
                                          className="rounded border border-[#f0c7c5] bg-white px-2 py-0.5 text-[11px] font-semibold text-critical hover:bg-criticalbg disabled:opacity-50"
                                        >
                                          Cancel item
                                        </button>
                                      )}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                              <div className="text-[11px] text-inksoft">
                                Subtotal <strong className="text-ink tabular-nums">{rupees(f.medicineSubtotalPaise)}</strong>
                                {f.allocatedDeliveryFeePaise && (
                                  <span> · Delivery share {rupees(f.allocatedDeliveryFeePaise)}</span>
                                )}
                              </div>
                              {fCancellable && (
                                <Button
                                  variant="ghost"
                                  disabled={busy}
                                  className="min-h-7 px-2.5 py-1 text-[11px] text-critical hover:bg-criticalbg"
                                  onClick={() => void cancelFulfilment(o.id, f.fulfilmentId)}
                                >
                                  Cancel fulfilment
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                )}

                {o.reassignments && o.reassignments.length > 0 && (
                  <Card className="space-y-2">
                    <h2 className="font-title text-sm font-bold text-ink">Reassignment Updates</h2>
                    <ul className="space-y-1.5 text-xs">
                      {o.reassignments.map((r, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-3 py-2">
                          <span>
                            <strong>{r.fromPharmacyName}</strong> →{' '}
                            {r.outcome === 'REASSIGNED' && r.toPharmacyName ? (
                              <strong>{r.toPharmacyName}</strong>
                            ) : (
                              <span className="font-semibold text-critical">No replacement available</span>
                            )}
                            {r.reason ? ` · ${r.reason}` : ''}
                          </span>
                          <span className="tabular-nums text-[11px] text-inksoft">
                            {formatDateTime(r.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                {o.refunds && o.refunds.length > 0 && (
                  <Card className="space-y-2">
                    <h2 className="font-title text-sm font-bold text-ink">Refund Status</h2>
                    <ul className="space-y-1.5 text-xs">
                      {o.refunds.map((ref) => (
                        <li
                          key={ref.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-3 py-2"
                        >
                          <div>
                            <span className="font-semibold text-ink">
                              {ref.refundType === 'FULL'
                                ? 'Full refund'
                                : ref.refundType === 'FULFILMENT'
                                  ? 'Fulfilment refund'
                                  : 'Item refund'}
                              : <span className="tabular-nums text-primary">{rupees(ref.amountPaise)}</span>
                            </span>
                            {BigInt(ref.deliveryRefundPaise) > 0n && (
                              <span className="text-inksoft">
                                {' '}
                                (incl. {rupees(ref.deliveryRefundPaise)} delivery)
                              </span>
                            )}
                            <p className="text-[11px] text-inksoft">{ref.reason}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusPill
                              tone={
                                ref.status === 'PROCESSED'
                                  ? 'success'
                                  : ref.status === 'REQUESTED'
                                    ? 'warning'
                                    : 'info'
                              }
                              label={formatStatusLabel(ref.status)}
                            />
                            <span className="tabular-nums text-[11px] text-inksoft">
                              {formatDateTime(ref.processedAt ?? ref.createdAt)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  {/* Items & Totals */}
                  <Card className="space-y-3">
                    <h2 className="font-headings text-base font-bold text-ink">Order Items</h2>
                    <ul className="divide-y divide-border text-sm">
                      {o.items.map((i, k) => (
                        <li key={k} className="flex justify-between gap-3 py-2.5 first:pt-0">
                          <span className="text-ink">
                            <span className="font-bold">{i.quantity}×</span> {i.medicineName}
                          </span>
                          <span className="font-semibold tabular-nums text-ink">
                            {rupees(i.totalPaise)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="space-y-1.5 border-t border-border pt-3 text-sm">
                      <div className="flex justify-between text-inksoft">
                        <span>Delivery</span>
                        <span className="tabular-nums">{rupees(o.deliveryFeePaise)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-ink">
                        <span>Total</span>
                        <span className="tabular-nums text-primary">{rupees(o.totalPaise)}</span>
                      </div>
                    </div>
                  </Card>

                  {/* Timeline & Rx */}
                  <div className="space-y-4">
                    {o.prescriptionStatus && (
                      <Card className="space-y-2">
                        <div className="flex items-center gap-2 text-primary">
                          <ShieldCheckIcon size={18} />
                          <h2 className="font-headings text-base font-bold text-ink">
                            Prescription Review
                          </h2>
                        </div>
                        <StatusPill
                          tone={getStatusTone(o.prescriptionStatus)}
                          label={formatStatusLabel(o.prescriptionStatus)}
                        />
                        {o.prescriptionReviewReason && (
                          <p className="text-xs text-inksoft">
                            Pharmacist note: {o.prescriptionReviewReason}
                          </p>
                        )}
                      </Card>
                    )}

                    <Card className="space-y-3">
                      <h2 className="font-headings text-base font-bold text-ink">Status History</h2>
                      <ol className="space-y-2.5 text-xs">
                        {o.events.map((e, i) => (
                          <li key={i} className="flex items-center justify-between gap-2">
                            <StatusPill
                              tone={getStatusTone(e.toStatus)}
                              label={formatStatusLabel(e.toStatus)}
                            />
                            <span className="tabular-nums text-inksoft">
                              {formatDateTime(e.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </Card>
                  </div>
                </div>

                {canCancel && (
                  <div className="flex justify-end">
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={async () => {
                        setErr('');
                        setBusy(true);
                        try {
                          await api(`/orders/${o.id}/cancel`, { method: 'POST' });
                          s.reload();
                        } catch (e) {
                          setErr(e instanceof Error ? e.message : 'Unable to cancel this order.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Cancel Order
                    </Button>
                  </div>
                )}
              </div>
            );
          }}
        </Async>
      )}
    </div>
  );
}
