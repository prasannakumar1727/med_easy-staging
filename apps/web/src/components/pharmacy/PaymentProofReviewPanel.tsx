/* eslint-disable @next/next/no-img-element -- private payment proof blobs are streamed via authenticated fetch */
'use client';
import { useEffect, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import {
  ErrorBanner,
  formatDateTime,
  formatStatusLabel,
  StatusPill,
} from '@/components/common/MedUi';
import { Async, Button, Card, SectionHeading } from '@/components/ui';

interface PaymentProofItem {
  proofId: string;
  orderId: string;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
  mimeType: string;
  reviewNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  orderStatus: string;
  paymentStatus: string;
  totalPaise: string;
  rxRequired: boolean;
  pharmacyName: string;
}

export function PaymentProofReviewPanel({ enabled }: { enabled: boolean }) {
  const proofs = useApi<PaymentProofItem[]>(enabled ? '/pharmacy/payment-proofs' : null);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [preview, setPreview] = useState<{ orderId: string; url: string; mime: string } | null>(
    null,
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview?.url],
  );

  if (!enabled) return null;

  const openScreenshot = async (orderId: string) => {
    setErr('');
    setNotice('');
    setSelectedOrderId(orderId);
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/payment-proof/document`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('Unable to open this payment screenshot.');
      const blob = await res.blob();
      setPreview({ orderId, url: URL.createObjectURL(blob), mime: blob.type });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to open screenshot.');
    }
  };

  const review = async (proof: PaymentProofItem, decision: 'APPROVED' | 'REJECTED') => {
    const note = (notes[proof.proofId] ?? '').trim();
    if (decision === 'REJECTED' && note.length < 3) {
      setErr('Add a short rejection reason so the customer knows why to re-upload.');
      return;
    }
    const prompt =
      decision === 'APPROVED'
        ? `Confirm receipt of ${rupees(proof.totalPaise)} for order ${proof.orderId.slice(0, 8).toUpperCase()}? This marks the order PAID.`
        : 'Reject this payment screenshot? The customer will be asked to upload a clear proof.';
    if (!window.confirm(prompt)) return;
    setErr('');
    setNotice('');
    setBusyId(proof.proofId);
    try {
      await api(`/pharmacy/payment-proofs/${proof.proofId}/review`, {
        method: 'POST',
        body: { decision, notes: note || undefined },
      });
      setNotice(
        decision === 'APPROVED'
          ? 'Payment verified and order marked PAID.'
          : 'Payment screenshot rejected.',
      );
      if (preview?.orderId === proof.orderId) {
        URL.revokeObjectURL(preview.url);
        setPreview(null);
      }
      proofs.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to record payment review.');
    } finally {
      setBusyId('');
    }
  };

  const pendingCount = (proofs.data ?? []).filter((p) => p.status === 'PENDING_VERIFICATION').length;

  return (
    <Card className="space-y-4">
      <SectionHeading
        title="UPI Payment Screenshots"
        detail="Review customer-uploaded payment proofs before marking orders paid."
        action={
          pendingCount > 0 ? (
            <StatusPill tone="warning" label={`${pendingCount} awaiting check`} />
          ) : (
            <StatusPill tone="success" label="All caught up" showDot={false} />
          )
        }
      />
      <ErrorBanner message={err} />
      {notice && (
        <div role="status" className="rounded-xl bg-successbg px-4 py-3 text-xs font-semibold text-success">
          {notice}
        </div>
      )}

      <Async
        s={proofs}
        empty={(list) => list.length === 0}
        emptyTitle="No payment screenshots submitted yet"
        emptyHint="When customers upload UPI payment screenshots, they will appear here for verification."
      >
        {(list) => (
          <div className="grid gap-4 lg:grid-cols-2">
            <ul className="space-y-3">
              {list.map((proof) => (
                <li
                  key={proof.proofId}
                  className={`space-y-3 rounded-xl border p-3.5 ${
                    selectedOrderId === proof.orderId ? 'border-primary bg-mist/40' : 'border-border bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-ink">
                        ORDER #{proof.orderId.slice(0, 8).toUpperCase()}
                      </p>
                      <p className="text-xs text-inksoft">
                        {formatDateTime(proof.createdAt)} · {proof.pharmacyName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-headings text-sm font-bold tabular-nums text-primary">
                        {rupees(proof.totalPaise)}
                      </span>
                      <StatusPill
                        tone={
                          proof.status === 'APPROVED'
                            ? 'success'
                            : proof.status === 'REJECTED'
                              ? 'critical'
                              : 'warning'
                        }
                        label={formatStatusLabel(proof.status)}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="ghost" onClick={() => void openScreenshot(proof.orderId)}>
                      View Screenshot
                    </Button>
                    <span className="text-[11px] text-inksoft">
                      Order status: {formatStatusLabel(proof.orderStatus)}
                    </span>
                  </div>

                  {proof.status === 'PENDING_VERIFICATION' && (
                    <div className="space-y-2 border-t border-border pt-2.5">
                      <input
                        type="text"
                        placeholder="Verification note (required if rejecting)"
                        value={notes[proof.proofId] ?? ''}
                        maxLength={400}
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [proof.proofId]: e.target.value }))
                        }
                        className="w-full rounded-xl border border-border px-3 py-2 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          disabled={busyId === proof.proofId}
                          onClick={() => void review(proof, 'APPROVED')}
                        >
                          {busyId === proof.proofId ? 'Saving…' : 'Approve Payment'}
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busyId === proof.proofId}
                          onClick={() => void review(proof, 'REJECTED')}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}

                  {proof.status !== 'PENDING_VERIFICATION' && proof.reviewNotes && (
                    <p className="text-xs text-inksoft">Note: {proof.reviewNotes}</p>
                  )}
                </li>
              ))}
            </ul>

            <div className="rounded-md border border-border bg-background p-4">
              {preview ? (
                preview.mime.startsWith('image/') ? (
                  <img
                    src={preview.url}
                    alt={`Payment screenshot for order ${preview.orderId.slice(0, 8)}`}
                    className="max-h-[480px] w-full rounded-xl border border-border bg-white object-contain"
                  />
                ) : (
                  <iframe
                    src={preview.url}
                    title="Payment screenshot PDF"
                    className="h-[480px] w-full rounded-xl border border-border bg-white"
                  />
                )
              ) : (
                <div className="grid min-h-[240px] place-items-center text-center text-xs text-inksoft">
                  Click &ldquo;View Screenshot&rdquo; on an order to inspect the customer&apos;s
                  private payment proof.
                </div>
              )}
            </div>
          </div>
        )}
      </Async>
    </Card>
  );
}
