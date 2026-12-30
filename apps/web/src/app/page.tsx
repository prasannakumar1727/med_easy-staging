'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useApi, useCartSummary, useMe } from '@/lib/hooks';
import { rupees } from '@/lib/api';
import {
  AccountNavIcon,
  ArrowRightIcon,
  BagIcon,
  CameraIcon,
  CategoryIcon,
  CheckIcon,
  ClockIcon,
  LocationPinIcon,
  MedEasyMark,
  MedicineIllustration,
  MicIcon,
  SearchIcon,
  ShieldCheckIcon,
  TruckIcon,
  WhatsAppChatIcon,
} from '@/components/icons/MedIcons';
import {
  ErrorBanner,
  Modal,
  RxIllustrationCard,
  StatusPill,
} from '@/components/common/MedUi';

interface Category {
  id: string;
  name: string;
  medicineCount: number;
}

interface CatalogueItem {
  id: string;
  name: string;
  genericName: string | null;
  packSize: string | null;
  requiresRx: boolean;
  isChronicEligible: boolean;
  categoryId: string | null;
  categoryName: string | null;
  fromPricePaise: string | null;
  pharmacyCount: number;
  availablePharmacyCount: number;
}

interface CatalogueResponse {
  items: CatalogueItem[];
  page: number;
  pageSize: number;
}

interface OrderSummary {
  id: string;
  status: string;
  totalPaise: string;
  createdAt: string;
}

function cleanCategoryName(name: string) {
  return name.replace(/^DEMO Synthetic\s+/i, '');
}

export default function HomePage() {
  const router = useRouter();
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const cart = useCartSummary(isCustomer);

  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [pincode, setPincode] = useState('');
  const [pincodeDraft, setPincodeDraft] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('category');
    if (param) setCategoryId(param);
  }, []);

  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);

  const categories = useApi<Category[]>('/catalogue/categories');
  const orders = useApi<OrderSummary[]>(isCustomer ? '/orders' : null);

  const activeOrder = useMemo(() => {
    const list = orders.data ?? [];
    return (
      list.find((o) => !['DELIVERED', 'CANCELLED', 'REJECTED', 'FAILED'].includes(o.status)) ?? null
    );
  }, [orders.data]);

  const activeStage = useMemo(() => {
    if (!activeOrder) return 0;
    if (['OUT_FOR_DELIVERY'].includes(activeOrder.status)) return 3;
    if (['ACCEPTED', 'PREPARING', 'READY_FOR_DISPATCH'].includes(activeOrder.status)) return 2;
    return 1;
  }, [activeOrder]);

  const cataloguePath = useMemo(() => {
    const q = new URLSearchParams({ pageSize: '50' });
    if (activeQuery) q.set('q', activeQuery);
    if (pincode) q.set('pincode', pincode);
    if (categoryId) q.set('categoryId', categoryId);
    return `/catalogue/search?${q.toString()}`;
  }, [activeQuery, pincode, categoryId]);

  const catalogue = useApi<CatalogueResponse>(cataloguePath);
  const items = catalogue.data?.items ?? [];
  const hasFilters = Boolean(activeQuery || pincode || categoryId);
  const displayedItems = showAll || hasFilters ? items : items.slice(0, 6);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const handleApplyPincode = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = pincodeDraft.trim();
    if (!cleaned) {
      setPincode('');
      setLocationModalOpen(false);
      return;
    }
    if (/^\d{6}$/.test(cleaned)) {
      setPincode(cleaned);
      setLocationModalOpen(false);
    }
  };

  const selectedCategoryName = categoryId
    ? cleanCategoryName(categories.data?.find((c) => c.id === categoryId)?.name ?? 'Category')
    : '';

  return (
    <div className="flex min-h-screen flex-col bg-background text-ink">
      {/* Exact #083f3a Pine Hero Header matching Medeasy_frontend */}
      <header className="bg-pine text-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 pb-4 pt-4 md:px-6">
          {/* Top brand + ETA + navigation row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white">
                <MedEasyMark size={24} showDot={false} />
              </div>
              <div className="min-w-0">
                <div className="font-headings text-lg font-bold leading-tight text-white">
                  Med Easy
                </div>
                <div className="text-[12px] leading-tight text-white/75">
                  Pharmacy, minus the wait
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-white">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                32 min
              </span>

              <div className="ml-1 hidden items-center gap-1.5 md:flex">
                <Link
                  href="/categories"
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white/85 hover:bg-white/10"
                >
                  Categories
                </Link>
                <Link
                  href="/prescriptions"
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white/85 hover:bg-white/10"
                >
                  Prescriptions
                </Link>
                <Link
                  href="/orders"
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white/85 hover:bg-white/10"
                >
                  Orders
                </Link>
                <Link
                  href="/cart"
                  className="relative inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                >
                  <BagIcon size={14} />
                  <span>Cart</span>
                  {cart.count > 0 && (
                    <span className="rounded-full bg-critical px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
                      {cart.count}
                    </span>
                  )}
                </Link>
              </div>

              <Link
                href="/demo-accounts"
                aria-label="Open Demo Accounts Hub"
                className="inline-flex shrink-0 items-center rounded-xl border border-white/25 bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/25 sm:px-3"
              >
                <span className="hidden sm:inline">Demo Accounts</span>
                <span className="sm:hidden">Demo</span>
              </Link>

              <Link
                href={me ? '/account' : '/login'}
                aria-label="Profile and login"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-ink transition-colors hover:bg-mist"
              >
                <AccountNavIcon size={18} />
              </Link>
            </div>
          </div>

          {/* Location / PIN code strip */}
          <div className="flex items-center gap-1.5 text-xs text-white/90">
            <LocationPinIcon size={14} className="shrink-0 text-white/75" />
            <span className="truncate font-medium">
              {pincode ? `PIN code ${pincode}, Tamil Nadu` : 'All verified demo pharmacies'}
            </span>
            <button
              type="button"
              onClick={() => {
                setPincodeDraft(pincode);
                setLocationModalOpen(true);
              }}
              className="ml-1 shrink-0 font-semibold text-white/85 underline underline-offset-2 hover:text-white"
            >
              {pincode ? 'Change' : 'Set PIN'}
            </button>
          </div>

          {/* Search Input Pill */}
          <form
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2 text-ink"
          >
            <SearchIcon size={18} className="shrink-0 text-inksoft" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (e.target.value === '') setActiveQuery('');
              }}
              placeholder="Search medicines, brands, salt..."
              className="flex-1 border-0 bg-transparent p-0 text-sm text-ink placeholder:text-muted-foreground focus:ring-0"
            />
            <button
              type="submit"
              className="hidden rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-pine sm:inline-flex"
            >
              Search
            </button>
            <button
              type="button"
              aria-label="Focus search"
              onClick={() => {
                const el = document.querySelector<HTMLInputElement>('input[type="search"]');
                el?.focus();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mist text-inksoft hover:text-ink"
            >
              <MicIcon size={16} />
            </button>
            <button
              type="button"
              aria-label="Upload prescription photo"
              onClick={() => router.push('/prescriptions/upload')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mist text-inksoft hover:text-ink"
            >
              <CameraIcon size={16} />
            </button>
          </form>

          {/* Trust strip */}
          <div className="flex flex-wrap items-center gap-3 text-[12px] text-white/85">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheckIcon size={14} />
              100% genuine
            </span>
            <span className="text-white/30">|</span>
            <span className="inline-flex items-center gap-1.5">
              <TruckIcon size={14} />
              Compare verified local pharmacies
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-4 pb-24 md:px-6 md:pb-12">
        {/* Top Responsive Hero Grid: Active Order + Rx Hero Card */}
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
          {activeOrder && (
            <section
              aria-label="Active order status"
              className="flex flex-col justify-between gap-3 rounded-2xl border border-border border-l-[3px] border-l-primary bg-white p-4 lg:col-span-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-bold uppercase tracking-wider text-primary">
                  ACTIVE ORDER · #{activeOrder.id.slice(0, 8)}
                </span>
                <Link
                  href={`/orders/${activeOrder.id}`}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  <span>Track</span>
                  <ArrowRightIcon size={12} />
                </Link>
              </div>

              <div className="font-headings text-base font-bold text-ink">
                {activeOrder.status === 'OUT_FOR_DELIVERY'
                  ? 'Out for delivery · Arriving soon'
                  : activeOrder.status === 'AWAITING_PRESCRIPTION_REVIEW'
                    ? 'Awaiting pharmacist review'
                    : 'Arriving today · In progress'}
              </div>

              <div className="pt-1">
                <div className="flex items-center">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-white">
                    <CheckIcon size={11} />
                  </span>
                  <div className={`h-0.5 flex-1 ${activeStage >= 2 ? 'bg-primary' : 'bg-border'}`} />
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      activeStage >= 2 ? 'bg-primary text-white' : 'border border-border bg-white'
                    }`}
                  >
                    {activeStage >= 2 && <CheckIcon size={11} />}
                  </span>
                  <div className={`h-0.5 flex-1 ${activeStage >= 3 ? 'bg-primary' : 'bg-border'}`} />
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      activeStage >= 3 ? 'bg-primary text-white' : 'border border-border bg-white'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        activeStage >= 3 ? 'bg-white' : 'bg-muted-foreground/40'
                      }`}
                    />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[12px] text-inksoft">
                  <span>Approved</span>
                  <span>Packed</span>
                  <span>Out for delivery</span>
                </div>
              </div>
            </section>
          )}

          {/* Prescription Hero Card (#083f3a) */}
          <section
            aria-label="Prescription upload"
            className={`${
              activeOrder ? 'lg:col-span-7' : 'lg:col-span-12'
            } relative flex items-center gap-4 overflow-hidden rounded-2xl bg-pine p-4 text-white md:p-5`}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-12 -right-10 h-48 w-48 rounded-full border-[24px] border-white/[0.05]"
            />
            <RxIllustrationCard className="relative z-10" />
            <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2">
              <h1 className="font-headings text-base font-bold leading-snug text-white md:text-xl">
                Have a prescription? Skip the search.
              </h1>
              <p className="text-xs leading-relaxed text-white/80 md:text-sm">
                Pharmacist reviews in ~15 min. No auto-approval, ever.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => router.push('/prescriptions/upload')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-mist"
                >
                  <CameraIcon size={14} />
                  <span>Upload Rx</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHowItWorksOpen(true)}
                  className="inline-flex items-center rounded-xl border border-white/25 bg-white/5 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/10"
                >
                  How it works
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Shop by category */}
        <section aria-label="Shop by category" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-headings text-lg font-bold text-ink">Shop by category</h2>
            <Link href="/categories" className="text-xs font-semibold text-primary hover:underline">
              View all
            </Link>
          </div>

          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
            {(categories.data ?? []).length > 0 ? (
              (categories.data ?? []).map((cat) => {
                const selected = categoryId === cat.id;
                const displayName = cleanCategoryName(cat.name);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryId(selected ? '' : cat.id)}
                    className="group flex shrink-0 flex-col items-center gap-1.5"
                  >
                    <div
                      className={`flex h-[68px] w-[68px] items-center justify-center rounded-2xl border transition-colors ${
                        selected
                          ? 'border-primary bg-secondary text-primary'
                          : 'border-border bg-white text-primary group-hover:border-primary'
                      }`}
                    >
                      <CategoryIcon slug={displayName} size={22} />
                    </div>
                    <span className="max-w-[78px] truncate text-[12px] font-medium text-ink">
                      {displayName}
                    </span>
                  </button>
                );
              })
            ) : categories.error ? (
              <ErrorBanner message={categories.error.message} className="w-full" />
            ) : (
              [1, 2, 3, 4, 5].map((n) => (
                <div
                  key={n}
                  className="h-[68px] w-[68px] shrink-0 animate-pulse rounded-2xl border border-border bg-white"
                />
              ))
            )}
          </div>
        </section>

        {/* Trust Metrics Bar */}
        <section
          aria-label="Platform metrics"
          className="grid grid-cols-3 divide-x divide-border py-2 text-center"
        >
          <div>
            <div className="font-headings text-base font-bold tabular-nums text-ink">
              {items.length > 0 ? `${items.length}+` : '—'}
            </div>
            <div className="text-[12px] text-inksoft">Medicines</div>
          </div>
          <div>
            <div className="font-headings text-base font-bold tabular-nums text-ink">4.8★</div>
            <div className="text-[12px] text-inksoft">Pharmacy rating</div>
          </div>
          <div>
            <div className="font-headings text-base font-bold tabular-nums text-ink">32 min</div>
            <div className="text-[12px] text-inksoft">Avg. delivery</div>
          </div>
        </section>

        {/* Medicine Catalogue / Frequently Reordered */}
        <section id="catalogue" aria-label="Medicines catalog" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-headings text-lg font-bold text-ink">
              {selectedCategoryName || (activeQuery ? 'Search results' : 'Frequently reordered')}
            </h2>
            <div className="flex items-center gap-3">
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveQuery('');
                    setPincode('');
                    setCategoryId('');
                  }}
                  className="text-xs font-semibold text-primary underline underline-offset-2"
                >
                  Clear filters
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPincodeDraft(pincode);
                  setLocationModalOpen(true);
                }}
                className="inline-flex items-center gap-1 text-xs text-inksoft hover:text-primary"
              >
                <ClockIcon size={13} />
                <span>{pincode ? `PIN ${pincode}` : 'All verified hubs'}</span>
              </button>
            </div>
          </div>

          <ErrorBanner message={catalogue.error?.message} />

          {catalogue.loading ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-28 animate-pulse rounded-2xl border border-border bg-white"
                />
              ))}
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="rounded-2xl border border-border bg-white p-8 text-center">
              <p className="font-headings font-bold text-ink">No medicines match your search</p>
              <p className="mt-1 text-xs text-inksoft">
                Try another term, category, or clear the PIN code filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-0 divide-y divide-border md:grid-cols-2 md:gap-4 md:divide-y-0 lg:grid-cols-3">
              {displayedItems.map((item) => {
                const inStock = item.availablePharmacyCount > 0;
                const formLabel = /syrup|liquid|drops|spray|suspension|solution/i.test(item.name)
                  ? 'SYRUP'
                  : /cream|gel|ointment/i.test(item.name)
                    ? 'GEL'
                    : /powder|sachet/i.test(item.name)
                      ? 'PACK'
                      : 'TAB';

                return (
                  <article
                    key={item.id}
                    className="flex items-stretch gap-3.5 py-4 md:rounded-2xl md:border md:border-border md:bg-white md:p-4 md:transition-colors md:hover:border-primary/60"
                  >
                    {/* Left Pill Thumbnail */}
                    <Link
                      href={`/medicine/${item.id}`}
                      className="flex h-[68px] w-[60px] shrink-0 flex-col items-center justify-center self-start rounded-xl border border-border bg-mist px-1 text-center text-primary"
                    >
                      <MedicineIllustration form={item.name} size={20} />
                      <span className="mt-1 max-w-full truncate text-[10px] font-semibold uppercase text-inksoft">
                        {formLabel}
                      </span>
                    </Link>

                    {/* Center Info */}
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Link
                        href={`/medicine/${item.id}`}
                        className="truncate text-sm font-bold leading-snug text-ink hover:text-primary"
                      >
                        {item.name}
                      </Link>
                      <p className="truncate text-xs text-inksoft">
                        {item.genericName || cleanCategoryName(item.categoryName ?? '')}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.packSize || 'Standard pack'}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-baseline gap-1.5">
                        <span className="text-sm font-bold tabular-nums text-ink">
                          {item.fromPricePaise ? rupees(item.fromPricePaise) : 'Unavailable'}
                        </span>
                        {item.fromPricePaise && (
                          <span className="text-[11px] font-medium text-inksoft">
                            onwards · {item.availablePharmacyCount}{' '}
                            {item.availablePharmacyCount === 1 ? 'hub' : 'hubs'}
                          </span>
                        )}
                      </div>

                      <span
                        className={`mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium ${
                          inStock ? 'text-success' : 'text-critical'
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full bg-current" />
                        {inStock
                          ? `${item.availablePharmacyCount} ${
                              item.availablePharmacyCount === 1 ? 'pharmacy' : 'pharmacies'
                            } in stock`
                          : 'Out of stock'}
                      </span>
                    </div>

                    {/* Right Column: Top Rx badge + Bottom View/Compare button */}
                    <div className="flex shrink-0 flex-col items-end justify-between gap-2">
                      {item.requiresRx ? (
                        <StatusPill tone="rx" label="Rx" showDot={false} />
                      ) : item.isChronicEligible ? (
                        <StatusPill tone="info" label="Refill" showDot={false} />
                      ) : (
                        <span />
                      )}

                      <Link
                        href={`/medicine/${item.id}`}
                        className="rounded-xl border border-primary bg-white px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-mist"
                      >
                        {inStock ? 'Compare' : 'View'}
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {!hasFilters && !showAll && items.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-3 text-xs font-semibold text-ink transition-colors hover:bg-mist"
            >
              <span>View all {items.length} medicines</span>
              <ArrowRightIcon size={14} />
            </button>
          )}
        </section>

        {/* WhatsApp Pharmacist Help Card */}
        <section
          aria-label="Pharmacist WhatsApp help"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#bde2c8] bg-whatsappbg p-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-whatsapp text-white">
              <WhatsAppChatIcon size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">Confused about a medicine?</p>
              <p className="text-xs text-inksoft">Chat with a licensed pharmacist desk</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setWhatsappOpen(true)}
            className="shrink-0 rounded-xl bg-whatsapp px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
          >
            Details
          </button>
        </section>

        {/* Licensed pharmacy compliance note */}
        <div className="flex items-center gap-2 pb-2 text-[12px] text-inksoft">
          <ShieldCheckIcon size={15} className="shrink-0 text-inksoft" />
          <span>
            Licensed pharmacy · Bills with batch no. · No substitutions without consent
          </span>
        </div>
      </main>

      {/* Location / PIN Code Modal */}
      <Modal
        open={locationModalOpen}
        onClose={() => setLocationModalOpen(false)}
        title="Set Delivery PIN Code"
        subtitle="Filter medicine prices by verified pharmacies serving your PIN code"
      >
        <form onSubmit={handleApplyPincode} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="pin-input" className="block text-xs font-semibold text-ink">
              6-digit PIN Code
            </label>
            <input
              id="pin-input"
              type="text"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              value={pincodeDraft}
              onChange={(e) => setPincodeDraft(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g. 600001"
              className="w-full rounded-xl border border-border px-3.5 py-2.5 text-sm tabular-nums"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setPincode('');
                setPincodeDraft('');
                setLocationModalOpen(false);
              }}
              className="rounded-xl border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-mist"
            >
              Show all hubs
            </button>
            <button
              type="submit"
              className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-pine"
            >
              Apply PIN
            </button>
          </div>
        </form>
      </Modal>

      {/* How It Works Modal */}
      <Modal
        open={howItWorksOpen}
        onClose={() => setHowItWorksOpen(false)}
        title="How Rx Verification Works"
        subtitle="Real licensed pharmacist review before packing"
      >
        <ol className="flex flex-col gap-3 text-xs text-ink">
          <li className="rounded-xl border border-border bg-background p-3">
            <span className="block font-bold">1. Upload your prescription</span>
            Take a clear photo or upload a PDF showing doctor name, registration number, date, and
            medicines.
          </li>
          <li className="rounded-xl border border-border bg-background p-3">
            <span className="block font-bold">2. Pharmacist reviews (~15 min)</span>
            A registered pharmacist checks validity and confirms exact strengths—no auto-approval.
          </li>
          <li className="rounded-xl border border-border bg-background p-3">
            <span className="block font-bold">3. Sealed delivery with batch invoice</span>
            Your order is packed with batch &amp; expiry details on the bill and dispatched.
          </li>
        </ol>
      </Modal>

      {/* WhatsApp Pharmacist Info Modal */}
      <Modal
        open={whatsappOpen}
        onClose={() => setWhatsappOpen(false)}
        title="Pharmacist Support"
        subtitle="Connected pharmacy notifications"
      >
        <div className="space-y-3 text-xs text-inksoft">
          <p>
            This environment is running in synthetic demo mode. Live outbound WhatsApp messaging is
            disabled by backend configuration.
          </p>
          <p>
            You can upload a prescription directly for a licensed pharmacist to review in the
            Pharmacist Desk, or view pharmacy WhatsApp settings from a Pharmacy Owner account.
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Link
              href="/support"
              className="rounded border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-mist"
            >
              Open Support Ticket
            </Link>
            <Link
              href="/prescriptions/upload"
              className="rounded bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-pine"
            >
              Upload Prescription
            </Link>
          </div>
        </div>
      </Modal>
    </div>
  );
}
