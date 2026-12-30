'use client';
import { FormEvent, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Async, Badge, Button, Card, Empty, ErrorBox, Field, Notice } from '@/components/ui';

interface Pharmacy {
  id: string;
  name: string;
  verificationStatus: string;
}
interface Medicine {
  id: string;
  name: string;
  genericName: string | null;
  requiresRx: boolean;
}
interface Listing extends Medicine {
  listingId: string;
  medicineId: string;
  pharmacyId: string;
  pharmacyName: string;
  pricePaise: string;
  mrpPaise: string;
  active: boolean;
  available: number;
}
interface ListingContext {
  pharmacies: Pharmacy[];
  listings: Listing[];
}

function toPaise(value: string) {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))).toString();
}

function fromPaise(value: string) {
  const amount = BigInt(value);
  return `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`;
}

export function ListingsPanel({ enabled }: { enabled: boolean }) {
  const state = useApi<ListingContext>(enabled ? '/pharmacy/listings' : null);
  const [pharmacyId, setPharmacyId] = useState('');
  const [medicineId, setMedicineId] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Medicine[]>([]);
  const [price, setPrice] = useState('');
  const [mrp, setMrp] = useState('');
  const [active, setActive] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  if (!enabled) return null;

  const findMedicines = async () => {
    setError(null);
    setMessage('');
    try {
      setResults(
        await api<Medicine[]>(`/pharmacy/listings/catalogue?q=${encodeURIComponent(search)}`),
      );
    } catch (e) {
      setError(e as Error);
    }
  };

  const save = async (event: FormEvent, context: ListingContext) => {
    event.preventDefault();
    setError(null);
    setMessage('');
    const targetPharmacyId = pharmacyId || context.pharmacies[0]?.id || '';
    const pricePaise = toPaise(price);
    const mrpPaise = toPaise(mrp);
    if (!targetPharmacyId || !medicineId || pricePaise === null || mrpPaise === null) {
      setError(new Error('Choose a pharmacy and medicine, then enter valid prices.'));
      return;
    }
    if (BigInt(pricePaise) > BigInt(mrpPaise)) {
      setError(new Error('MRP must be greater than or equal to price.'));
      return;
    }
    const selectedPharmacy = context.pharmacies.find((p) => p.id === targetPharmacyId);
    setSaving(true);
    try {
      await api('/pharmacy/listings', {
        method: 'POST',
        body: {
          pharmacyId: targetPharmacyId,
          medicineId,
          pricePaise,
          mrpPaise,
          active: selectedPharmacy?.verificationStatus === 'VERIFIED' && active,
        },
      });
      setMessage('Listing saved.');
      state.reload();
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-headings text-lg font-bold text-ink">Medicine listings & pricing</h2>
        <p className="text-xs text-inksoft">
          Manage the medicines, selling prices, MRP, and availability for your pharmacy.
        </p>
      </div>
      {error && <ErrorBox error={error} />}
      {message && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {message}
        </p>
      )}
      <Async s={state}>
        {(context) => {
          const currentPharmacyId = pharmacyId || context.pharmacies[0]?.id || '';
          const currentListing = context.listings.find(
            (listing) =>
              listing.pharmacyId === currentPharmacyId && listing.medicineId === medicineId,
          );
          const selectedMedicine =
            results.find((medicine) => medicine.id === medicineId) ?? currentListing;
          const choices = results.slice();
          if (
            currentListing &&
            !choices.some((medicine) => medicine.id === currentListing.medicineId)
          )
            choices.unshift(currentListing);
          return (
            <>
              {context.pharmacies.length === 0 ? (
                <Empty title="No pharmacy memberships found" />
              ) : (
                <Card>
                  <h3 className="font-semibold">Add or update a listing</h3>
                  <form className="mt-4 space-y-4" onSubmit={(event) => save(event, context)}>
                    <label className="block space-y-1 text-sm font-medium">
                      Pharmacy
                      <select
                        className="w-full rounded-xl border border-brand-100 bg-white px-3 py-2 text-sm"
                        value={currentPharmacyId}
                        onChange={(event) => {
                          const id = event.target.value;
                          setPharmacyId(id);
                          const existing = context.listings.find(
                            (listing) =>
                              listing.pharmacyId === id && listing.medicineId === medicineId,
                          );
                          setPrice(existing ? fromPaise(existing.pricePaise) : '');
                          setMrp(existing ? fromPaise(existing.mrpPaise) : '');
                          setActive(
                            existing?.active ??
                              context.pharmacies.find((pharmacy) => pharmacy.id === id)
                                ?.verificationStatus === 'VERIFIED',
                          );
                        }}
                      >
                        {context.pharmacies.map((pharmacy) => (
                          <option key={pharmacy.id} value={pharmacy.id}>
                            {pharmacy.name} ({pharmacy.verificationStatus.toLowerCase()})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-60 flex-1">
                        <Field
                          label="Search medicines"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void findMedicines();
                            }
                          }}
                          maxLength={80}
                        />
                      </div>
                      <Button type="button" onClick={() => void findMedicines()}>
                        Search
                      </Button>
                    </div>
                    <label className="block space-y-1 text-sm font-medium">
                      Medicine
                      <select
                        className="w-full rounded-xl border border-brand-100 bg-white px-3 py-2 text-sm"
                        value={medicineId}
                        onChange={(event) => {
                          const id = event.target.value;
                          setMedicineId(id);
                          const existing = context.listings.find(
                            (listing) =>
                              listing.pharmacyId === currentPharmacyId && listing.medicineId === id,
                          );
                          setPrice(existing ? fromPaise(existing.pricePaise) : '');
                          setMrp(existing ? fromPaise(existing.mrpPaise) : '');
                          setActive(
                            existing?.active ??
                              context.pharmacies.find(
                                (pharmacy) => pharmacy.id === currentPharmacyId,
                              )?.verificationStatus === 'VERIFIED',
                          );
                        }}
                      >
                        <option value="">Select a medicine</option>
                        {choices.map((medicine) => (
                          <option key={medicine.id} value={medicine.id}>
                            {medicine.name}
                            {medicine.requiresRx ? ' (prescription required)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedMedicine?.requiresRx && (
                      <Notice>
                        Prescription-required medicines remain subject to server-side controls and
                        prescription review.
                      </Notice>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Selling price (₹)"
                        type="number"
                        min="0"
                        step="0.01"
                        value={price}
                        onChange={(event) => setPrice(event.target.value)}
                        required
                      />
                      <Field
                        label="MRP (₹)"
                        type="number"
                        min="0"
                        step="0.01"
                        value={mrp}
                        onChange={(event) => setMrp(event.target.value)}
                        required
                      />
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={
                          context.pharmacies.find((p) => p.id === currentPharmacyId)
                            ?.verificationStatus === 'VERIFIED' && active
                        }
                        disabled={
                          context.pharmacies.find((p) => p.id === currentPharmacyId)
                            ?.verificationStatus !== 'VERIFIED'
                        }
                        onChange={(event) => setActive(event.target.checked)}
                      />
                      Available to customers
                    </label>
                    <Button type="submit" disabled={saving}>
                      {saving ? 'Saving…' : currentListing ? 'Update listing' : 'Save listing'}
                    </Button>
                  </form>
                </Card>
              )}
              <Card className="overflow-x-auto">
                <h3 className="mb-3 font-semibold">Current listings</h3>
                {context.listings.length === 0 ? (
                  <p className="text-sm text-slate-500">No listings have been added yet.</p>
                ) : (
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <caption className="sr-only">Pharmacy medicine listings</caption>
                    <thead>
                      <tr className="border-b border-slate-100 text-xs text-slate-500">
                        <th className="pb-2 pr-3">Pharmacy</th>
                        <th className="px-3 pb-2">Medicine</th>
                        <th className="px-3 pb-2 text-right">Price</th>
                        <th className="px-3 pb-2 text-right">MRP</th>
                        <th className="px-3 pb-2 text-right">Available stock</th>
                        <th className="px-3 pb-2">Status</th>
                        <th className="pb-2 pl-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {context.listings.map((listing) => (
                        <tr key={listing.listingId} className="border-t border-brand-50">
                          <td className="py-2 pr-3">{listing.pharmacyName}</td>
                          <td className="px-3 py-2">
                            {listing.name}
                            {listing.requiresRx && (
                              <span className="ml-1 text-xs text-amber-800">Rx</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {rupees(listing.pricePaise)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {rupees(listing.mrpPaise)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {listing.available}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <Badge tone={listing.active ? 'green' : 'slate'}>
                              {listing.active ? 'Active' : 'Inactive'}
                            </Badge>
                          </td>
                          <td className="py-2 pl-3 text-right">
                            <Button
                              variant="ghost"
                              onClick={() => {
                                setPharmacyId(listing.pharmacyId);
                                setMedicineId(listing.medicineId);
                                setPrice(fromPaise(listing.pricePaise));
                                setMrp(fromPaise(listing.mrpPaise));
                                setActive(listing.active);
                              }}
                            >
                              Edit
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
            </>
          );
        }}
      </Async>
    </div>
  );
}
