'use client';
import { FormEvent, useMemo, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  SectionHeading,
} from '@/components/ui';

interface Batch {
  id: string;
  name: string;
  batchNumber: string;
  expiryDate: string;
  quantityOnHand: number;
  quantityReserved: number;
  available: number;
  pricePaise: string;
  mrpPaise: string;
  recalled: boolean;
}
interface ListingOption {
  listingId: string;
  pharmacyName: string;
  name: string;
  active: boolean;
}
interface BatchForm {
  id?: string;
  listingId: string;
  batchNumber: string;
  expiryDate: string;
  quantity: string;
}
const freshBatch = (): BatchForm => ({
  listingId: '',
  batchNumber: '',
  expiryDate: '',
  quantity: '',
});
const daysUntil = (date: string) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return Math.round(
    (Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5,
  );
};

function batchTone(batch: Batch) {
  if (batch.recalled || daysUntil(batch.expiryDate) < 0) return 'red' as const;
  if (batch.available <= 5 || daysUntil(batch.expiryDate) <= 90) return 'amber' as const;
  return 'green' as const;
}
function batchStatus(batch: Batch) {
  if (batch.recalled) return 'Recalled';
  if (daysUntil(batch.expiryDate) < 0) return 'Expired';
  if (batch.available <= 5) return 'Low stock';
  if (daysUntil(batch.expiryDate) <= 90) return 'Expiring soon';
  return 'Healthy';
}

export function InventoryPanel({ enabled, onChanged }: { enabled: boolean; onChanged?: () => void }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const inventory = useApi<Batch[]>(
    enabled ? `/pharmacy/inventory?q=${encodeURIComponent(query)}` : null,
  );
  const listings = useApi<ListingOption[]>(enabled ? '/pharmacy/inventory/listings' : null);
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState('');
  const [batchForm, setBatchForm] = useState<BatchForm | null>(null);
  const [adjustingId, setAdjustingId] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const alerts = useMemo(() => {
    const rows = inventory.data ?? [];
    return {
      low: rows.filter((batch) => !batch.recalled && batch.available <= 5).length,
      expiring: rows.filter(
        (batch) =>
          !batch.recalled && daysUntil(batch.expiryDate) >= 0 && daysUntil(batch.expiryDate) <= 90,
      ).length,
      expired: rows.filter((batch) => !batch.recalled && daysUntil(batch.expiryDate) < 0).length,
      recalled: rows.filter((batch) => batch.recalled).length,
    };
  }, [inventory.data]);

  if (!enabled) return null;

  const saveBatch = async (event: FormEvent, options: ListingOption[]) => {
    event.preventDefault();
    if (!batchForm) return;
    setError(null);
    setNotice('');
    setSaving(true);
    try {
      if (batchForm.id) {
        await api(`/pharmacy/inventory/batches/${batchForm.id}`, {
          method: 'PUT',
          body: { batchNumber: batchForm.batchNumber, expiryDate: batchForm.expiryDate },
        });
        setNotice('Batch details updated and recorded in audit trail.');
      } else {
        const listingId = batchForm.listingId || options[0]?.listingId;
        if (!listingId) throw new Error('Choose a medicine listing before receiving stock.');
        await api('/pharmacy/inventory/batches', {
          method: 'POST',
          body: {
            listingId,
            batchNumber: batchForm.batchNumber,
            expiryDate: batchForm.expiryDate,
            quantity: Number(batchForm.quantity),
          },
        });
        setNotice('Stock batch received and recorded.');
      }
      setBatchForm(null);
      inventory.reload();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to save batch.'));
    } finally {
      setSaving(false);
    }
  };

  const adjustStock = async (batch: Batch) => {
    const change = Number(delta);
    if (!Number.isInteger(change) || change === 0 || !reason.trim()) {
      setError(new Error('Enter a non-zero whole-unit adjustment and a reason.'));
      return;
    }
    if (change < 0 && !window.confirm(`Reduce ${batch.name} stock by ${Math.abs(change)} units?`))
      return;
    setError(null);
    setNotice('');
    setSaving(true);
    try {
      await api(`/pharmacy/inventory/batches/${batch.id}/adjust`, {
        method: 'POST',
        body: { delta: change, reason: reason.trim() },
      });
      setNotice('Stock adjustment recorded in the inventory audit trail.');
      setAdjustingId('');
      setDelta('');
      setReason('');
      inventory.reload();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to adjust stock.'));
    } finally {
      setSaving(false);
    }
  };

  const recall = async (batch: Batch) => {
    if (!window.confirm(`Recall batch ${batch.batchNumber} of ${batch.name}?`)) return;
    setError(null);
    setNotice('');
    try {
      await api(`/pharmacy/inventory/batches/${batch.id}/recall`, { method: 'POST' });
      setNotice('Batch marked recalled and logged in audit trail.');
      inventory.reload();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to recall this batch.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headings text-lg font-bold text-ink">Inventory & batch tracking</h2>
          <p className="text-xs text-inksoft">
            Track stock by medicine and batch. Receipts, edits, recalls and quantity adjustments are
            audited.
          </p>
        </div>
        <Button
          onClick={() => {
            setError(null);
            setBatchForm(freshBatch());
          }}
        >
          + Add medicine batch
        </Button>
      </div>

      {error && <ErrorBox error={error} />}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}

      {batchForm && (
        <Card>
          <SectionHeading
            title={batchForm.id ? 'Edit batch details' : 'Receive medicine batch'}
            action={
              <button
                type="button"
                onClick={() => setBatchForm(null)}
                className="text-sm text-slate-600 underline"
              >
                Close
              </button>
            }
          />
          <Async s={listings}>
            {(options) =>
              options.length === 0 && !batchForm.id ? (
                <p className="text-sm text-slate-600">
                  Add a medicine listing before receiving a stock batch.
                </p>
              ) : (
                <form
                  className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
                  onSubmit={(event) => void saveBatch(event, options)}
                >
                  {!batchForm.id && (
                    <label className="space-y-1 text-sm font-medium sm:col-span-2">
                      Medicine listing
                      <select
                        required
                        value={batchForm.listingId || options[0]?.listingId || ''}
                        onChange={(event) =>
                          setBatchForm({ ...batchForm, listingId: event.target.value })
                        }
                        className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                      >
                        <option value="" disabled>
                          Select medicine
                        </option>
                        {options.map((listing) => (
                          <option key={listing.listingId} value={listing.listingId}>
                            {listing.pharmacyName}: {listing.name}
                            {listing.active ? '' : ' (inactive)'}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <Field
                    label="Batch number"
                    value={batchForm.batchNumber}
                    onChange={(event) =>
                      setBatchForm({ ...batchForm, batchNumber: event.target.value })
                    }
                    maxLength={40}
                    required
                  />
                  <Field
                    label="Expiry date"
                    type="date"
                    value={batchForm.expiryDate.slice(0, 10)}
                    onChange={(event) =>
                      setBatchForm({ ...batchForm, expiryDate: event.target.value })
                    }
                    required
                  />
                  {!batchForm.id && (
                    <Field
                      label="Quantity received"
                      type="number"
                      min="1"
                      max="100000"
                      step="1"
                      value={batchForm.quantity}
                      onChange={(event) =>
                        setBatchForm({ ...batchForm, quantity: event.target.value })
                      }
                      required
                    />
                  )}
                  <div className="flex items-end">
                    <Button type="submit" disabled={saving}>
                      {saving ? 'Saving…' : batchForm.id ? 'Save changes' : 'Receive stock'}
                    </Button>
                  </div>
                </form>
              )
            }
          </Async>
        </Card>
      )}

      <Card>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <form
            className="flex w-full max-w-xl gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setQuery(search.trim());
            }}
          >
            <label htmlFor="inventory-search" className="sr-only">
              Search medicine or batch number
            </label>
            <input
              id="inventory-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search medicine name or batch number"
              maxLength={80}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
            />
            <Button type="submit">Search</Button>
          </form>
          <div className="flex flex-wrap gap-2" aria-label="Inventory alerts for current results">
            <Badge tone={alerts.low ? 'amber' : 'green'}>{alerts.low} low stock</Badge>
            <Badge tone={alerts.expiring ? 'amber' : 'green'}>
              {alerts.expiring} expiring soon
            </Badge>
            {alerts.expired > 0 && <Badge tone="red">{alerts.expired} expired</Badge>}
            {alerts.recalled > 0 && <Badge tone="red">{alerts.recalled} recalled</Badge>}
          </div>
        </div>

        <Async s={inventory} empty={(batches) => batches.length === 0}>
          {(batches) => (
            <div className="mt-4">
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <caption className="sr-only">Pharmacy inventory batches</caption>
                  <thead>
                    <tr className="border-b border-slate-100 text-xs text-slate-500">
                      <th className="pb-3 pr-3 font-medium">Medicine</th>
                      <th className="px-3 pb-3 font-medium">Batch no.</th>
                      <th className="px-3 pb-3 font-medium">Expiry</th>
                      <th className="px-3 pb-3 text-right font-medium">Available</th>
                      <th className="px-3 pb-3 text-right font-medium">Reserved</th>
                      <th className="px-3 pb-3 text-right font-medium">MRP</th>
                      <th className="px-3 pb-3 font-medium">Status</th>
                      <th className="pb-3 pl-3 text-right font-medium">Manage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((batch) => (
                      <tr key={batch.id} className="border-b border-slate-50 last:border-0">
                        <td className="py-3 pr-3 font-medium text-slate-800">{batch.name}</td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-600">
                          {batch.batchNumber}
                        </td>
                        <td className="px-3 py-3 text-slate-600">
                          {new Date(
                            `${batch.expiryDate.slice(0, 10)}T12:00:00+05:30`,
                          ).toLocaleDateString('en-IN', {
                            month: '2-digit',
                            year: 'numeric',
                            timeZone: 'Asia/Kolkata',
                          })}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{batch.available}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-500">
                          {batch.quantityReserved}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {rupees(batch.mrpPaise)}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <Badge tone={batchTone(batch)}>{batchStatus(batch)}</Badge>
                        </td>
                        <td className="py-3 pl-3">
                          <div className="flex justify-end gap-1">
                            {!batch.recalled && (
                              <>
                                <Button
                                  variant="ghost"
                                  className="px-2"
                                  onClick={() => {
                                    setError(null);
                                    setBatchForm({
                                      id: batch.id,
                                      listingId: '',
                                      batchNumber: batch.batchNumber,
                                      expiryDate: batch.expiryDate.slice(0, 10),
                                      quantity: '',
                                    });
                                  }}
                                >
                                  Edit
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="px-2"
                                  onClick={() => {
                                    setError(null);
                                    setAdjustingId(adjustingId === batch.id ? '' : batch.id);
                                  }}
                                >
                                  Adjust
                                </Button>
                                <Button
                                  variant="danger"
                                  className="px-2"
                                  onClick={() => void recall(batch)}
                                >
                                  Recall
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="space-y-3 lg:hidden">
                {batches.map((batch) => (
                  <li key={batch.id} className="rounded-xl border border-slate-100 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{batch.name}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          Batch {batch.batchNumber} · expires{' '}
                          {new Date(
                            `${batch.expiryDate.slice(0, 10)}T12:00:00+05:30`,
                          ).toLocaleDateString('en-IN', {
                            month: 'short',
                            year: 'numeric',
                            timeZone: 'Asia/Kolkata',
                          })}
                        </p>
                      </div>
                      <Badge tone={batchTone(batch)}>{batchStatus(batch)}</Badge>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-sm">
                      <span>
                        {batch.available} available ({batch.quantityReserved} reserved)
                      </span>
                      <span className="font-medium">{rupees(batch.mrpPaise)} MRP</span>
                    </div>
                    {!batch.recalled && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setBatchForm({
                              id: batch.id,
                              listingId: '',
                              batchNumber: batch.batchNumber,
                              expiryDate: batch.expiryDate.slice(0, 10),
                              quantity: '',
                            })
                          }
                        >
                          Edit details
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => setAdjustingId(adjustingId === batch.id ? '' : batch.id)}
                        >
                          Adjust stock
                        </Button>
                        <Button variant="danger" onClick={() => void recall(batch)}>
                          Recall batch
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {batches.map(
                (batch) =>
                  adjustingId === batch.id &&
                  !batch.recalled && (
                    <form
                      key={`adjust-${batch.id}`}
                      className="mt-4 grid gap-3 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-[1fr_2fr_auto]"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void adjustStock(batch);
                      }}
                    >
                      <Field
                        label="Adjustment (+/- units)"
                        type="number"
                        step="1"
                        min="-100000"
                        max="100000"
                        value={delta}
                        onChange={(event) => setDelta(event.target.value)}
                        required
                      />
                      <Field
                        label="Reason for audit record"
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        maxLength={200}
                        minLength={3}
                        required
                      />
                      <div className="flex items-end gap-2">
                        <Button type="submit" disabled={saving}>
                          {saving ? 'Saving…' : 'Record adjustment'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setAdjustingId('')}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ),
              )}
            </div>
          )}
        </Async>
        <p className="mt-4 text-xs text-slate-500">
          Alert counts apply to the current search results, limited to the first 200 matching
          batches.
        </p>
      </Card>
    </div>
  );
}
