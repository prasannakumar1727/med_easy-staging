'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError, rupees } from '@/lib/api';
import { notifyCartChanged, useApi, useCartSummary, useMe } from '@/lib/hooks';
import {
  BackArrowIcon,
  BagIcon,
  CapsuleIcon,
  ClockIcon,
  MinusSquareIcon,
  PlusSquareIcon,
  RxBoxIcon,
  ShieldCheckIcon,
  SquareCheckIcon,
} from '@/components/icons/MedIcons';
import { ErrorBanner, StatusPill } from '@/components/common/MedUi';
import { setGuestItem } from '@/lib/guestCart';

interface Listing {
  listingId: string;
  pharmacy: string;
  city: string;
  pincode: string;
  pricePaise: string;
  mrpPaise: string;
  available: number;
}

interface MedicineDetail {
  id: string;
  name: string;
  genericName: string | null;
  manufacturer: string | null;
  packSize: string | null;
  categoryName: string | null;
  requiresRx: boolean;
  isChronicEligible: boolean;
  rxUnverified: boolean;
  referencePricePaise: string | null;
  imagePath: string | null;
  imageAttribution: string | null;
  imageLicense: string | null;
  imageSourceUrl: string | null;
  listings: Listing[];
}

export default function MedicineDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const cart = useCartSummary(isCustomer);

  const s = useApi<MedicineDetail>(`/catalogue/medicines/${id}`);
  const [selectedListingId, setSelectedListingId] = useState('');
  const [qty, setQty] = useState(1);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [addedMsg, setAddedMsg] = useState('');

  const m = s.data;
  const activeListing =
    m?.listings.find((l) => l.listingId === selectedListingId) ?? m?.listings[0] ?? null;

  const discountPct =
    activeListing && BigInt(activeListing.mrpPaise) > BigInt(activeListing.pricePaise)
      ? Math.round(
          Number(
            ((BigInt(activeListing.mrpPaise) - BigInt(activeListing.pricePaise)) * 100n) /
              BigInt(activeListing.mrpPaise),
          ),
        )
      : 0;

  const handleAdd = async (listing: Listing, quantity: number) => {
    setErr(null);
    setAddedMsg('');
    if (!me) {
      try {
        setGuestItem({ listingId: listing.listingId, quantity, pharmacy: listing.pharmacy });
        router.push('/cart');
      } catch (cause) {
        setErr(cause instanceof Error ? cause.message : 'Unable to add this item to cart.');
      }
      return;
    }
    setSaving(true);
    try {
      await api('/cart/items', {
        method: 'PUT',
        body: { listingId: listing.listingId, quantity },
      });
      notifyCartChanged();
      setAddedMsg(`Added ${quantity} × ${m?.name ?? 'item'} from ${listing.pharmacy}`);
      router.push('/cart');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        router.push('/login');
        return;
      }
      setErr(cause instanceof Error ? cause.message : 'Unable to add this item to cart.');
    } finally {
      setSaving(false);
    }
  };

  const categoryLabel = m?.categoryName?.replace(/^DEMO Synthetic\s+/i, '') || 'Medicines';

  return (
    <div className="flex min-h-screen flex-col bg-background font-body text-ink md:px-6 md:py-6">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col overflow-hidden bg-background md:rounded-2xl md:border md:border-border md:bg-white">
        {/* Top Summary Header matching Medeasy_frontend MedicineDetailsPage */}
        <div className="border-b border-border bg-white px-5 pb-4 pt-5">
          <div className="flex items-center justify-between gap-2">
            <Link
              href="/"
              aria-label="Back to home"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-mist text-ink transition-colors hover:bg-secondary"
            >
              <BackArrowIcon size={16} />
            </Link>

            <div className="truncate px-2 text-xs font-semibold text-inksoft">
              {m ? `${categoryLabel} / ${m.name}` : 'Medicine Details'}
            </div>

            {me === null && (
              <Link
                href={`/login?next=/medicine/${id}`}
                className="ml-auto shrink-0 text-xs font-semibold text-primary underline"
              >
                Sign in
              </Link>
            )}
            <Link
              href="/cart"
              aria-label={`View cart with ${cart.count} items`}
              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-mist text-ink transition-colors hover:bg-secondary"
            >
              <BagIcon size={16} />
              {cart.count > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-white">
                  {cart.count}
                </span>
              )}
            </Link>
          </div>

          <ErrorBanner message={err ?? s.error?.message} className="mt-4" />
          {addedMsg && (
            <div role="status" className="mt-3 rounded-xl bg-successbg px-4 py-2.5 text-xs font-semibold text-success">
              {addedMsg}
            </div>
          )}

          {s.loading ? (
            <div className="mt-4 flex animate-pulse gap-4">
              <div className="h-[104px] w-[92px] shrink-0 rounded-lg border border-border bg-mist" />
              <div className="flex-1 space-y-2 py-1">
                <div className="h-4 w-28 rounded bg-mist" />
                <div className="h-5 w-44 rounded bg-mist" />
                <div className="h-4 w-32 rounded bg-mist" />
              </div>
            </div>
          ) : m ? (
            <div className="mt-4 flex gap-4">
              <div className="flex h-[104px] w-[92px] shrink-0 flex-col items-center justify-center rounded-lg border border-border bg-mist px-1 text-center text-primary md:h-32 md:w-28">
                {m.imagePath ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.imagePath} alt={m.name} className="max-h-full w-full object-contain" />
                ) : (
                  <>
                    <CapsuleIcon size={34} />
                    <div className="mt-1 text-[11px] text-inksoft">No verified photo</div>
                  </>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {m.rxUnverified ? (
                    <StatusPill tone="rx" label="Prescription status not verified" />
                  ) : m.requiresRx ? (
                    <StatusPill tone="rx" label="Rx required" />
                  ) : (
                    <StatusPill tone="info" label="OTC" />
                  )}
                  <StatusPill
                    tone={(activeListing?.available ?? 0) > 0 ? 'success' : 'critical'}
                    label={(activeListing?.available ?? 0) > 0 ? 'In stock' : 'Out of stock'}
                  />
                  {m.isChronicEligible && <StatusPill tone="pending" label="Refill eligible" showDot={false} />}
                </div>

                <h1 className="mt-1.5 font-headings text-lg font-bold leading-tight text-ink md:text-2xl">
                  {m.name}
                </h1>
                <div className="mt-0.5 text-xs text-inksoft">
                  {[m.genericName, categoryLabel, m.packSize].filter(Boolean).join(' · ')}
                </div>

                {activeListing ? (
                  <>
                    <div className="mt-2 flex flex-wrap items-baseline gap-2">
                      <span className="text-lg font-bold tabular-nums text-ink">
                        {rupees(activeListing.pricePaise)}
                      </span>
                      {discountPct > 0 && (
                        <>
                          <span className="text-xs tabular-nums text-muted-foreground line-through">
                            {rupees(activeListing.mrpPaise)}
                          </span>
                          <span className="rounded-sm bg-successbg px-1.5 py-0.5 text-[11px] font-bold text-success">
                            {discountPct}% OFF
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 text-[12px] tabular-nums text-muted-foreground">
                      Inclusive of taxes · {activeListing.pharmacy}
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-xs font-semibold text-critical">
                      No verified pharmacy sells this yet
                    </p>
                    {m.referencePricePaise && (
                      <p className="mt-1 text-xs text-inksoft">
                        Catalogue list price {rupees(m.referencePricePaise)}. This is reference
                        information, not a selling price.
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          ) : null}
        </div>

        {m && (
          <>
            {/* Pine Rx Verification Banner */}
            {m.requiresRx && !m.rxUnverified && (
              <div className="flex items-center gap-2.5 bg-pine px-5 py-3 text-white">
                <RxBoxIcon size={18} className="shrink-0" />
                <div className="text-xs leading-snug">
                  <span className="font-bold">Prescription will be verified. </span>
                  <span className="opacity-85">
                    <Link href="/prescriptions/upload" className="underline">
                      Upload now
                    </Link>{' '}
                    or attach at checkout before dispatch.
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x md:divide-border">
              {/* How to take / Clinical Info */}
              <div className="mt-2.5 border-y border-border bg-white px-5 py-4 md:mt-0 md:border-y-0">
                <h2 className="font-body text-[15px] font-bold text-ink">Medicine Details</h2>
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-md border border-border bg-background px-1 py-2.5">
                    <div className="truncate text-xs font-bold text-ink">
                      {m.packSize || 'Standard'}
                    </div>
                    <div className="text-[11px] text-inksoft">Pack size</div>
                  </div>
                  <div className="rounded-md border border-border bg-background px-1 py-2.5">
                    <div className="truncate text-xs font-bold text-ink">{categoryLabel}</div>
                    <div className="text-[11px] text-inksoft">Category</div>
                  </div>
                  <div className="rounded-md border border-border bg-background px-1 py-2.5">
                    <div className="text-xs font-bold tabular-nums text-ink">
                      {activeListing ? `${activeListing.available} left` : '—'}
                    </div>
                    <div className="text-[11px] text-inksoft">Selected hub</div>
                  </div>
                </div>

                <div className="mt-3 space-y-2 text-xs leading-relaxed">
                  <div className="flex gap-2">
                    <span className="mt-0.5 shrink-0 text-success">
                      <SquareCheckIcon size={13} />
                    </span>
                    <span>
                      <span className="font-semibold">Manufacturer: </span>
                      {m.manufacturer || 'Not listed'}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <span className="mt-0.5 shrink-0 text-warning">
                      <ClockIcon size={13} />
                    </span>
                    <span>
                      <span className="font-semibold">Dosage guidance: </span>
                      Follow your physician&apos;s prescribed schedule. Do not double-dose.
                    </span>
                  </div>
                </div>

                <div className="mt-3 border-t border-border pt-2 text-[11px] text-muted-foreground">
                  Batch tracked on bill · Store as directed on the pack · This information is not
                  medical advice.
                </div>
                {m.imagePath && m.imageSourceUrl && (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    Photo:{' '}
                    <a href={m.imageSourceUrl} rel="noreferrer" target="_blank" className="underline">
                      {m.imageAttribution}
                    </a>{' '}
                    ({m.imageLicense})
                  </div>
                )}
              </div>

              {/* Substitutes & Multi-pharmacy Comparison */}
              <div className="mt-2.5 border-y border-border bg-white px-5 py-4 md:mt-0 md:border-y-0">
                <h2 className="font-body text-[15px] font-bold text-ink">
                  Compare Verified Pharmacies
                </h2>
                <p className="mt-0.5 text-xs text-inksoft">
                  We never auto-substitute. Choose the pharmacy listing you prefer.
                </p>

                {m.listings.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-border bg-background p-4 text-center text-xs text-inksoft">
                    No verified pharmacy listings available right now.
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {m.listings.map((listing) => {
                      const isSelected = activeListing?.listingId === listing.listingId;
                      return (
                        <button
                          key={listing.listingId}
                          type="button"
                          onClick={() => {
                            setSelectedListingId(listing.listingId);
                            setQty(1);
                          }}
                          className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                            isSelected
                              ? 'border-primary bg-mist'
                              : 'border-border bg-white hover:border-primary/50'
                          }`}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white text-primary border border-border">
                            <ShieldCheckIcon size={18} />
                          </div>
                          <div className="min-w-0 flex-1 text-xs">
                            <div className="truncate font-bold text-ink">{listing.pharmacy}</div>
                            <div className="truncate text-inksoft">
                              {listing.city} · PIN {listing.pincode} ·{' '}
                              <span
                                className={
                                  listing.available > 0 ? 'font-semibold text-success' : 'text-critical'
                                }
                              >
                                {listing.available > 0
                                  ? `${listing.available} in stock`
                                  : 'Out of stock'}
                              </span>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="text-sm font-bold tabular-nums text-ink">
                              {rupees(listing.pricePaise)}
                            </div>
                            <div className="text-[11px] tabular-nums text-muted-foreground">
                              MRP {rupees(listing.mrpPaise)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="h-24 md:h-2" />

            {/* Sticky QtyStepper + Add to Cart Bar */}
            {activeListing && (
              <div className="fixed bottom-0 left-0 right-0 z-20 flex items-center gap-3 border-t border-border bg-white px-5 py-3 md:static md:mt-auto">
                <div className="flex items-center overflow-hidden rounded-md border border-primary">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="flex h-9 w-9 items-center justify-center text-primary hover:bg-mist"
                  >
                    <MinusSquareIcon size={13} />
                  </button>
                  <div className="min-w-[30px] text-center text-xs font-bold tabular-nums text-ink">
                    {qty}
                  </div>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() =>
                      setQty((q) => Math.min(Math.max(1, activeListing.available), Math.min(20, q + 1)))
                    }
                    className="flex h-9 w-9 items-center justify-center bg-primary text-white hover:bg-pine"
                  >
                    <PlusSquareIcon size={13} />
                  </button>
                </div>

                {me === undefined ? (
                  <button
                    type="button"
                    disabled
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary/60 py-3 text-sm font-semibold text-white md:max-w-sm"
                  >
                    Checking account…
                  </button>
                ) : isCustomer || !me ? (
                  <button
                    type="button"
                    disabled={saving || activeListing.available <= 0}
                    onClick={() => void handleAdd(activeListing, qty)}
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-pine disabled:opacity-40 md:max-w-sm"
                  >
                    <BagIcon size={16} />
                    <span>
                      {saving
                        ? 'Adding…'
                        : activeListing.available <= 0
                          ? 'Out of stock'
                          : `Add to cart · ${rupees(BigInt(activeListing.pricePaise) * BigInt(qty))}`}
                    </span>
                  </button>
                ) : (
                  <Link
                    href="/login"
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-pine md:max-w-sm"
                  >
                    Switch to Customer Account
                  </Link>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
