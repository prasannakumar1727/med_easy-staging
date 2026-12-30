/* eslint-disable @next/next/no-img-element -- private prescription blobs are not public image URLs */
'use client';
import { useEffect, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { RxMessagesPanel } from '@/components/common/RxMessagesPanel';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  SectionHeading,
} from '@/components/ui';

interface ReviewQueueItem {
  id: string;
  status: string;
  createdAt: string;
  orderId: string;
  orderStatus: string;
  totalPaise: string;
  pharmacyName: string;
  pharmacyCity: string;
}
interface Reviewer {
  fullName: string;
  registrationNumber: string;
  council: string;
}
interface ReviewEvent {
  decision: string;
  notes: string | null;
  createdAt: string;
  pharmacistName: string;
  registrationNumber: string;
}
interface DemoExtraction {
  mode: 'DEMO_ONLY_TEXT_PARSE';
  text: string[];
  medicineDetails: { name: string; dosage: string | null }[];
  missingFields: string[];
  notice: string;
}

export function PrescriptionReviewPanel({
  enabled,
  onChanged,
}: {
  enabled: boolean;
  onChanged?: () => void;
}) {
  const queue = useApi<ReviewQueueItem[]>(enabled ? '/prescriptions/queue' : null);
  const reviewer = useApi<Reviewer>(enabled ? '/prescriptions/reviewer' : null);
  const [selectedId, setSelectedId] = useState('');
  const [document, setDocument] = useState<{ url: string; mime: string } | null>(null);
  const [extraction, setExtraction] = useState<DemoExtraction | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const selected = queue.data?.find((item) => item.id === selectedId);
  const history = useApi<ReviewEvent[]>(
    enabled && selectedId ? `/prescriptions/${selectedId}/reviews` : null,
  );

  useEffect(() => {
    if (!selectedId && queue.data?.[0]) setSelectedId(queue.data[0].id);
  }, [queue.data, selectedId]);
  useEffect(
    () => () => {
      if (document?.url) URL.revokeObjectURL(document.url);
    },
    [document?.url],
  );

  if (!enabled) return null;

  const openDocument = async (id: string) => {
    setError(null);
    setNotice('');
    setSelectedId(id);
    setDocument(null);
    setExtraction(null);
    try {
      const response = await fetch(`/api/v1/prescriptions/${id}/document`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('You are not authorized to view this prescription.');
      const blob = await response.blob();
      setDocument({ url: URL.createObjectURL(blob), mime: blob.type });
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to open the private document.'));
    }
  };

  const extractDemoText = async () => {
    if (!selected) return;
    setError(null);
    setExtracting(true);
    try {
      setExtraction(await api<DemoExtraction>(`/prescriptions/${selected.id}/demo-extraction`));
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to extract demo PDF text.'));
    } finally {
      setExtracting(false);
    }
  };

  const decide = async (decision: 'APPROVED' | 'REJECTED' | 'CLARIFICATION_REQUESTED') => {
    if (!selected) return;
    if (decision === 'CLARIFICATION_REQUESTED' && !notes.trim()) {
      setError(new Error('Add a clarification question before requesting more information.'));
      return;
    }
    const confirmation =
      decision === 'APPROVED'
        ? 'Approve this prescription after completing your review?'
        : decision === 'REJECTED'
          ? 'Reject this prescription?'
          : 'Send this clarification request to the customer?';
    if (!window.confirm(confirmation)) return;
    setError(null);
    setNotice('');
    setBusy(true);
    try {
      await api(`/prescriptions/${selected.id}/review`, {
        method: 'POST',
        body: { decision, notes: notes.trim() || undefined },
      });
      setNotice(
        decision === 'APPROVED'
          ? 'Prescription approved and review recorded.'
          : decision === 'REJECTED'
            ? 'Prescription rejected and review recorded.'
            : 'Clarification request recorded.',
      );
      setNotes('');
      setDocument(null);
      setSelectedId('');
      queue.reload();
      history.reload();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to record prescription review.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headings text-lg font-bold text-ink">
            Prescription review & pharmacist desk
          </h2>
          <p className="text-xs text-inksoft">
            Review prescriptions linked to your pharmacy orders. Document views, messages, and
            decisions are audited.
          </p>
        </div>
        {reviewer.data && (
          <Badge tone="amber">
            {reviewer.data.fullName} · {reviewer.data.registrationNumber}
          </Badge>
        )}
      </div>

      {error && <ErrorBox error={error} />}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}

      <Async
        s={queue}
        empty={(items) => items.length === 0}
        emptyTitle="No pending prescription reviews"
        emptyHint="This queue shows prescriptions linked to orders from your pharmacy membership."
      >
        {(items) => (
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(245px,0.75fr)_minmax(0,2fr)]">
            <Card className="xl:sticky xl:top-6">
              <SectionHeading
                title="Pending reviews"
                action={<Badge tone="amber">{items.length}</Badge>}
              />
              <ul className="space-y-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void openDocument(item.id)}
                      aria-current={selectedId === item.id ? 'true' : undefined}
                      className={`w-full rounded-xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 ${
                        selectedId === item.id
                          ? 'border-brand-300 bg-brand-50'
                          : 'border-slate-100 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-700">
                          RX-{item.id.slice(0, 8).toUpperCase()}
                        </span>
                        <Badge
                          tone={item.status === 'CLARIFICATION_REQUESTED' ? 'amber' : 'blue'}
                        >
                          {item.status.replaceAll('_', ' ').toLowerCase()}
                        </Badge>
                      </div>
                      <p className="mt-2 text-sm font-medium">{item.pharmacyName}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        Order {item.orderId.slice(0, 8).toUpperCase()} · {item.pharmacyCity}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>

            {selected ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <SectionHeading
                    title="Uploaded prescription"
                    detail={`RX-${selected.id.slice(0, 8).toUpperCase()} · Private document`}
                  />
                  {document ? (
                    document.mime.startsWith('image/') ? (
                      <img
                        src={document.url}
                        alt={`Prescription document ${selected.id.slice(0, 8)}`}
                        className="max-h-[560px] w-full rounded-lg border border-slate-100 object-contain"
                      />
                    ) : document.mime === 'application/pdf' ? (
                      <iframe
                        src={document.url}
                        title="Private prescription PDF"
                        className="h-[560px] w-full rounded-lg border border-slate-200"
                      />
                    ) : (
                      <p className="text-sm text-slate-600">
                        This document format cannot be previewed.
                      </p>
                    )
                  ) : (
                    <div className="grid min-h-64 place-items-center rounded-lg border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
                      <div>
                        <p className="font-medium text-slate-800">
                          Open the private document to review
                        </p>
                        <p className="mt-1 text-sm text-slate-500">
                          Access is checked by the API and recorded in the audit trail.
                        </p>
                        <Button className="mt-4" onClick={() => void openDocument(selected.id)}>
                          Open prescription
                        </Button>
                      </div>
                    </div>
                  )}
                  {document && (
                    <button
                      type="button"
                      onClick={() => {
                        const link = window.document.createElement('a');
                        link.href = document.url;
                        link.download = `prescription-${selected.id.slice(0, 8)}`;
                        link.click();
                      }}
                      className="mt-3 text-sm font-medium text-brand-700 underline"
                    >
                      Download private document
                    </button>
                  )}
                  {document?.mime === 'application/pdf' && (
                    <section
                      aria-label="Demo-only PDF text extraction"
                      className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            Synthetic PDF text extraction
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            Demo-only text parsing; this is not OCR or clinical analysis.
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          disabled={extracting}
                          onClick={() => void extractDemoText()}
                        >
                          {extracting ? 'Extracting…' : 'Extract sample text'}
                        </Button>
                      </div>
                      {extraction && (
                        <div
                          aria-live="polite"
                          className="mt-4 space-y-3 border-t border-amber-200 pt-3"
                        >
                          <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                            Demo-only result · no clinical interpretation
                          </p>
                          <dl className="space-y-2 text-sm">
                            <div>
                              <dt className="font-medium">Medicine details</dt>
                              <dd className="text-slate-700">
                                {extraction.medicineDetails.length
                                  ? extraction.medicineDetails
                                      .map(
                                        (medicine) =>
                                          `${medicine.name} · dosage ${
                                            medicine.dosage ?? 'not stated'
                                          }`,
                                      )
                                      .join('; ')
                                  : 'No medicine names are present in this synthetic sample.'}
                              </dd>
                            </div>
                            <div>
                              <dt className="font-medium">Missing or uncertain fields</dt>
                              <dd className="text-slate-700">
                                {extraction.missingFields.join(' ')}
                              </dd>
                            </div>
                          </dl>
                          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-xs leading-5 text-slate-700">
                            {extraction.text.join('\n')}
                          </pre>
                          <p className="text-xs text-slate-600">{extraction.notice}</p>
                        </div>
                      )}
                    </section>
                  )}
                  <p className="mt-3 text-xs leading-5 text-slate-500">
                    Confirm prescriber credentials, date and dosage before recording a decision. No
                    automatic prescription approval is performed.
                  </p>
                </Card>

                <div className="space-y-4">
                  <Card>
                    <SectionHeading
                      title="Linked order"
                      action={<Badge tone="amber">Review pending</Badge>}
                    />
                    <dl className="space-y-3 text-sm">
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Order</dt>
                        <dd className="font-mono text-xs">
                          {selected.orderId.slice(0, 8).toUpperCase()}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Order status</dt>
                        <dd>{selected.orderStatus.replaceAll('_', ' ').toLowerCase()}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Order total</dt>
                        <dd className="font-medium tabular-nums">
                          {rupees(selected.totalPaise)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-slate-500">Fulfilling pharmacy</dt>
                        <dd className="text-right">
                          {selected.pharmacyName}, {selected.pharmacyCity}
                        </dd>
                      </div>
                    </dl>
                  </Card>

                  <Card>
                    <SectionHeading
                      title="Review decision"
                      detail={
                        reviewer.data
                          ? `${reviewer.data.fullName} · ${reviewer.data.council}`
                          : 'Loading reviewer identity'
                      }
                    />
                    <p className="mb-3 text-xs text-slate-500">
                      Reviewer ID / Reg: {reviewer.data?.registrationNumber ?? '—'}
                    </p>
                    <label className="block space-y-1 text-sm font-medium">
                      Review note or clarification question
                      <textarea
                        value={notes}
                        onChange={(event) => setNotes(event.target.value)}
                        maxLength={500}
                        rows={4}
                        placeholder="Record the clinical review outcome or the information requested."
                        className="w-full resize-y rounded-lg border border-slate-200 p-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                      />
                    </label>
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      <Button
                        disabled={busy || !document}
                        onClick={() => void decide('APPROVED')}
                      >
                        {busy ? 'Recording…' : 'Approve Rx'}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy || !document || !notes.trim()}
                        onClick={() => void decide('CLARIFICATION_REQUESTED')}
                      >
                        Request clarification
                      </Button>
                      <Button
                        variant="danger"
                        disabled={busy || !document}
                        onClick={() => void decide('REJECTED')}
                      >
                        Reject
                      </Button>
                    </div>
                    <div className="mt-4 border-t border-border pt-3">
                      <RxMessagesPanel prescriptionId={selected.id} />
                    </div>
                  </Card>

                  <Card>
                    <SectionHeading title="Review history & audit trail" />
                    <Async
                      s={history}
                      empty={(events) => events.length === 0}
                      emptyTitle="No review history recorded"
                      emptyHint="Recorded decisions and clarification requests will appear here."
                    >
                      {(events) => (
                        <ol className="space-y-3">
                          {events.map((event, index) => (
                            <li
                              key={`${event.createdAt}-${index}`}
                              className="border-l-2 border-brand-100 pl-3"
                            >
                              <p className="text-sm font-medium">
                                {event.decision.replaceAll('_', ' ').toLowerCase()}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                {event.pharmacistName} · Reg. {event.registrationNumber} ·{' '}
                                {new Date(event.createdAt).toLocaleString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })}
                              </p>
                              {event.notes && (
                                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                                  {event.notes}
                                </p>
                              )}
                            </li>
                          ))}
                        </ol>
                      )}
                    </Async>
                  </Card>
                </div>
              </div>
            ) : (
              <Card className="text-sm text-slate-600">Select a prescription to review.</Card>
            )}
          </div>
        )}
      </Async>
    </div>
  );
}
