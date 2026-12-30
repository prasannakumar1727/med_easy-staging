'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { PaymentProofReviewPanel } from '@/components/pharmacy/PaymentProofReviewPanel';
import { InventoryPanel } from '@/components/pharmacy/InventoryPanel';
import { PrescriptionReviewPanel } from '@/components/pharmacy/PrescriptionReviewPanel';
import { ListingsPanel } from '@/components/pharmacy/ListingsPanel';
import { WhatsappPanel } from '@/components/pharmacy/WhatsappPanel';
import { ProfileStaffPanel } from '@/components/pharmacy/ProfileStaffPanel';
import { EarningsAuditPanel } from '@/components/pharmacy/EarningsAuditPanel';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  MetricCard,
  PageHeading,
  SectionHeading,
  Skeleton,
  StatusBadge,
} from '@/components/ui';

type TabKey =
  | 'overview'
  | 'inventory'
  | 'prescriptions'
  | 'payments'
  | 'listings'
  | 'earnings'
  | 'whatsapp'
  | 'profile';

interface Dashboard {
  stats: {
    ordersToday: number;
    pendingAcceptance: number;
    accepted: number;
    readyForDispatch: number;
    completedToday: number;
    salesTodayPaise: string;
    pendingPrescriptionReviews?: number;
  };
  weekSales: { day: string; salesPaise: string }[];
  stockAlerts: {
    id: string;
    name: string;
    batchNumber: string;
    expiryDate: string;
    recalled: boolean;
    available: number;
    lowStock: boolean;
  }[];
  incomingOrders: {
    id: string;
    fulfilmentId: string;
    status: string;
    paymentStatus: string;
    paymentMethod?: 'UPI' | 'COD';
    totalPaise: string;
    medicineSubtotalPaise?: string;
    allocatedDeliveryFeePaise?: string;
    rxRequired: boolean;
    createdAt: string;
    deliveryPartnerId: string | null;
    deliveryPartnerName: string | null;
  }[];
}
interface DeliveryPartner {
  id: string;
  fullName: string;
}
interface PharmacyOrderItem {
  itemId: string;
  medicineName: string;
  quantity: number;
  unitPricePaise: string;
  totalPaise: string;
  itemStatus: string;
}
interface PharmacyOrder {
  id: string;
  orderId: string;
  fulfilmentId: string;
  fulfilmentStatus: string;
  status: string;
  paymentMethod?: 'UPI' | 'COD';
  paymentStatus?: string;
  medicineSubtotalPaise?: string;
  allocatedDeliveryFeePaise?: string;
  totalPaise?: string;
  isSplitOrder?: boolean;
  rxRequired: boolean;
  prescriptionStatus: string | null;
  prescriptionReviewReason: string | null;
  deliveryPartnerId?: string | null;
  deliveryPartnerName?: string | null;
  items?: PharmacyOrderItem[];
  customerAddress?: { line1: string; city: string; pincode: string };
  createdAt: string;
}

function orderAction(status: string) {
  if (status === 'AWAITING_PHARMACY') return { step: 'accept', label: 'Accept order' };
  if (status === 'ACCEPTED') return { step: 'preparing', label: 'Start preparing' };
  if (status === 'PREPARING') return { step: 'ready', label: 'Mark ready' };
  return null;
}

function PharmacyDashboardInner() {
  const me = useMe();
  const router = useRouter();
  const searchParams = useSearchParams();

  const roles = me?.roles ?? [];
  const isOwner = roles.includes('PHARMACY_OWNER');
  const isManager = roles.includes('PHARMACY_MANAGER');
  const isLegacyPharmacist = roles.includes('PHARMACIST');
  const isLegacyInventory = roles.includes('INVENTORY_STAFF');

  const canOverview = isOwner || isManager;
  const canInventory = isOwner || isManager || isLegacyInventory;
  const canRxReview = isOwner || isLegacyPharmacist;
  const canPayments = isOwner || isManager || isLegacyPharmacist;
  const canListings = isOwner || isManager;
  const canEarnings = isOwner || isManager;
  const canWhatsapp = isOwner;
  const canProfile = isOwner || isManager;

  const hasAnyPharmacyAccess =
    canOverview || canInventory || canRxReview || canPayments || canListings || canEarnings;

  const tabs = useMemo(() => {
    const items: { key: TabKey; label: string; allowed: boolean; badge?: number }[] = [
      { key: 'overview', label: 'Orders & Overview', allowed: canOverview },
      { key: 'inventory', label: 'Inventory & Batches', allowed: canInventory },
      { key: 'prescriptions', label: 'Rx Review Desk', allowed: canRxReview },
      { key: 'payments', label: 'Payment Proofs', allowed: canPayments },
      { key: 'listings', label: 'Listings & Pricing', allowed: canListings },
      { key: 'earnings', label: 'Earnings & Audit', allowed: canEarnings },
      { key: 'whatsapp', label: 'WhatsApp Orders', allowed: canWhatsapp },
      { key: 'profile', label: 'Profile & Staff', allowed: canProfile },
    ];
    return items.filter((item) => item.allowed);
  }, [
    canOverview,
    canInventory,
    canRxReview,
    canPayments,
    canListings,
    canEarnings,
    canWhatsapp,
    canProfile,
  ]);

  const requestedTab = searchParams.get('tab') as TabKey | null;
  const activeTab: TabKey =
    requestedTab && tabs.some((t) => t.key === requestedTab)
      ? requestedTab
      : tabs[0]?.key ?? 'overview';

  const setTab = (next: TabKey) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'overview') params.delete('tab');
    else params.set('tab', next);
    const qs = params.toString();
    router.replace(qs ? `/pharmacy?${qs}` : '/pharmacy', { scroll: false });
  };

  const state = useApi<Dashboard>(canOverview ? '/pharmacy/dashboard' : null);
  const deliveryPartners = useApi<DeliveryPartner[]>(
    canOverview ? '/pharmacy/delivery-partners' : null,
  );
  const recentOrders = useApi<PharmacyOrder[]>(canOverview ? '/pharmacy/orders' : null);

  const [error, setError] = useState<Error | null>(null);
  const [busyOrder, setBusyOrder] = useState('');
  const [busyAssignment, setBusyAssignment] = useState('');
  const [selectedPartners, setSelectedPartners] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const refreshOverview = () => {
    if (canOverview) {
      state.reload();
      recentOrders.reload();
    }
  };

  const act = async (orderId: string, fulfilmentId: string, step: string) => {
    let reason: string | undefined;
    if (step === 'reject') {
      const input = window.prompt(
        'Reject this fulfilment? Your reserved stock will be released and we will attempt reassignment. Optional reason:',
        '',
      );
      if (input === null) return;
      reason = input.trim() || undefined;
    }
    setError(null);
    setNotice('');
    setBusyOrder(fulfilmentId);
    try {
      const qs = `?fulfilmentId=${encodeURIComponent(fulfilmentId)}`;
      const res = await api<{ outcome?: string }>(`/pharmacy/orders/${orderId}/${step}${qs}`, {
        method: 'POST',
        body: step === 'reject' && reason ? { reason } : undefined,
      });
      if (step === 'reject') {
        setNotice(
          res.outcome === 'REASSIGNED'
            ? 'Fulfilment rejected, stock released, and items reassigned to another eligible pharmacy.'
            : res.outcome === 'UNAVAILABLE'
              ? 'Fulfilment rejected, stock released, and affected items marked unavailable (no replacement in stock).'
              : 'Fulfilment rejected.',
        );
      } else {
        setNotice('Fulfilment status updated.');
      }
      refreshOverview();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to update fulfilment status.'));
    } finally {
      setBusyOrder('');
    }
  };

  const assignDeliveryPartner = async (
    orderId: string,
    fulfilmentId: string,
    partnerId: string,
  ) => {
    if (!partnerId) return;
    setError(null);
    setNotice('');
    setBusyAssignment(fulfilmentId);
    try {
      await api(`/delivery/assign/${orderId}`, {
        method: 'POST',
        body: { partnerId, fulfilmentId },
      });
      setNotice('Delivery partner assigned for this fulfilment.');
      refreshOverview();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to assign delivery partner.'));
    } finally {
      setBusyAssignment('');
    }
  };

  const deliveryAssignment = (order: Dashboard['incomingOrders'][number]) => {
    const partnerId = selectedPartners[order.fulfilmentId] ?? '';
    return (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        {order.deliveryPartnerId && (
          <Badge tone="green">
            {order.deliveryPartnerName ? order.deliveryPartnerName : 'Assigned'}
          </Badge>
        )}
        <label className="sr-only" htmlFor={`delivery-partner-${order.fulfilmentId}`}>
          Delivery partner for fulfilment {order.fulfilmentId.slice(0, 8)}
        </label>
        <select
          id={`delivery-partner-${order.fulfilmentId}`}
          value={partnerId}
          onChange={(event) =>
            setSelectedPartners((current) => ({
              ...current,
              [order.fulfilmentId]: event.target.value,
            }))
          }
          disabled={deliveryPartners.loading || busyAssignment === order.fulfilmentId}
          className="min-h-9 rounded border border-border bg-white px-2 text-xs"
        >
          <option value="">{order.deliveryPartnerId ? 'Reassign partner' : 'Select partner'}</option>
          {(deliveryPartners.data ?? []).map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.fullName}
            </option>
          ))}
        </select>
        <Button
          disabled={!partnerId || busyAssignment === order.fulfilmentId}
          onClick={() => void assignDeliveryPartner(order.id, order.fulfilmentId, partnerId)}
        >
          {busyAssignment === order.fulfilmentId
            ? 'Saving…'
            : order.deliveryPartnerId
              ? 'Reassign'
              : 'Assign'}
        </Button>
      </div>
    );
  };

  const pendingOrdersCount = state.data?.stats.pendingAcceptance ?? 0;
  const stockAlertCount = state.data?.stockAlerts.length ?? 0;
  const pendingRxCount = state.data?.stats.pendingPrescriptionReviews ?? 0;

  return (
    <>
      <PageHeading
        title="Pharmacy Owner Dashboard"
        description="Unified workspace for orders, inventory & batches, prescription review, payments, listings, earnings, audit logs, and pharmacy settings."
        action={
          canRxReview && pendingRxCount > 0 ? (
            <Button onClick={() => setTab('prescriptions')}>
              Review Rx ({pendingRxCount})
            </Button>
          ) : canInventory ? (
            <Button variant="ghost" onClick={() => setTab('inventory')}>
              Manage inventory
            </Button>
          ) : undefined
        }
      />

      {error && <ErrorBox error={error} />}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}

      {me === undefined ? (
        <Skeleton />
      ) : !hasAnyPharmacyAccess ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Pharmacy owner account required</p>
          <p className="text-sm text-inksoft">
            Sign in with a pharmacy owner account to manage orders, inventory, and prescriptions.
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
        <div className="space-y-5">
          {/* Unified Tab Navigation */}
          <div
            role="tablist"
            aria-label="Pharmacy Owner dashboard sections"
            className="flex gap-1.5 overflow-x-auto rounded-lg border border-border bg-white p-1.5"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              const badgeCount =
                tab.key === 'overview'
                  ? pendingOrdersCount
                  : tab.key === 'inventory'
                    ? stockAlertCount
                    : tab.key === 'prescriptions'
                      ? pendingRxCount
                      : 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(tab.key)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-primary text-white'
                      : 'text-inksoft hover:bg-mist hover:text-ink'
                  }`}
                >
                  <span>{tab.label}</span>
                  {badgeCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-rxbg text-rx'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab Panels */}
          {activeTab === 'overview' && canOverview && (
            <div className="space-y-5">
              <Async s={state}>
                {(dashboard) => {
                  const maximumSales = Math.max(
                    1,
                    ...dashboard.weekSales.map((sale) => Number(sale.salesPaise)),
                  );
                  const today = new Intl.DateTimeFormat('en-CA', {
                    timeZone: 'Asia/Kolkata',
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                  }).format(new Date());
                  return (
                    <>
                      <section
                        aria-label="Today's order summary"
                        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
                      >
                        <MetricCard
                          label="Today’s orders"
                          value={dashboard.stats.ordersToday}
                          detail="Since midnight (IST)"
                        />
                        <MetricCard
                          label="Pending acceptance"
                          value={dashboard.stats.pendingAcceptance}
                          detail="Action needed"
                          accent
                        />
                        <MetricCard
                          label="Pending Rx reviews"
                          value={dashboard.stats.pendingPrescriptionReviews ?? 0}
                          detail="Awaiting review"
                          accent={(dashboard.stats.pendingPrescriptionReviews ?? 0) > 0}
                        />
                        <MetricCard
                          label="Accepted / preparing"
                          value={dashboard.stats.accepted}
                          detail="In progress"
                        />
                        <MetricCard
                          label="Ready for dispatch"
                          value={dashboard.stats.readyForDispatch}
                          detail="Awaiting rider"
                        />
                        <MetricCard
                          label="Completed today"
                          value={dashboard.stats.completedToday}
                          detail={`${rupees(dashboard.stats.salesTodayPaise)} delivered`}
                        />
                      </section>

                      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.9fr)]">
                        <Card>
                          <SectionHeading
                            title="Weekly completed sales"
                            detail="Based on orders marked delivered in the last seven days."
                            action={<Badge tone="blue">IST</Badge>}
                          />
                          {dashboard.weekSales.length === 0 ? (
                            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                              No completed sales in this period.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              <svg
                                role="img"
                                aria-label="Weekly completed sales bar chart"
                                viewBox="0 0 700 180"
                                className="h-48 w-full"
                              >
                                <line
                                  x1="0"
                                  y1="145"
                                  x2="700"
                                  y2="145"
                                  stroke="#e3ded2"
                                  strokeWidth="1.5"
                                />
                                {dashboard.weekSales.map((sale, idx) => {
                                  const amount = Number(sale.salesPaise);
                                  const label = new Date(
                                    `${sale.day}T12:00:00+05:30`,
                                  ).toLocaleDateString('en-IN', {
                                    timeZone: 'Asia/Kolkata',
                                    weekday: 'short',
                                  });
                                  const barHeight = amount
                                    ? Math.max(10, Math.round((amount / maximumSales) * 110))
                                    : 4;
                                  const x = idx * 100 + 28;
                                  const y = 145 - barHeight;
                                  return (
                                    <g key={sale.day}>
                                      <rect
                                        x={x}
                                        y={y}
                                        width="44"
                                        height={barHeight}
                                        rx="6"
                                        fill={amount ? '#0c5c53' : '#ede9de'}
                                      />
                                      {amount > 0 && (
                                        <text
                                          x={x + 22}
                                          y={y - 6}
                                          textAnchor="middle"
                                          fill="#5d6865"
                                          fontSize="11"
                                          fontWeight="600"
                                        >
                                          {rupees(sale.salesPaise)}
                                        </text>
                                      )}
                                      <text
                                        x={x + 22}
                                        y="166"
                                        textAnchor="middle"
                                        fill="#5d6865"
                                        fontSize="12"
                                      >
                                        {label}
                                      </text>
                                    </g>
                                  );
                                })}
                              </svg>
                            </div>
                          )}
                          <p className="mt-3 text-xs text-slate-500">
                            Today’s delivered total: {rupees(dashboard.stats.salesTodayPaise)}
                          </p>
                        </Card>

                        <Card>
                          <SectionHeading
                            title="Stock & batch alerts"
                            detail="Low stock is five or fewer available units; expiry alerts cover 90 days."
                            action={
                              <button
                                type="button"
                                onClick={() => setTab('inventory')}
                                className="text-xs font-medium text-brand-700 underline"
                              >
                                Open Inventory
                              </button>
                            }
                          />
                          {dashboard.stockAlerts.length === 0 ? (
                            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                              No low-stock, recalled or near-expiry batches.
                            </p>
                          ) : (
                            <ul className="space-y-2">
                              {dashboard.stockAlerts.slice(0, 6).map((batch) => {
                                const expiryDay = batch.expiryDate.slice(0, 10);
                                const expiryDate = new Date(`${expiryDay}T12:00:00+05:30`);
                                const expired = expiryDay <= today;
                                const tone =
                                  batch.recalled || expired
                                    ? 'red'
                                    : batch.lowStock
                                      ? 'amber'
                                      : 'blue';
                                return (
                                  <li
                                    key={batch.id}
                                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-100 p-3"
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate text-sm font-medium">{batch.name}</p>
                                      <p className="mt-1 text-xs text-slate-500">
                                        Batch {batch.batchNumber} · {batch.available} available ·
                                        Expires{' '}
                                        {Number.isNaN(expiryDate.getTime())
                                          ? 'Date unavailable'
                                          : expiryDate.toLocaleDateString('en-IN', {
                                              month: 'short',
                                              year: 'numeric',
                                              timeZone: 'Asia/Kolkata',
                                            })}
                                      </p>
                                    </div>
                                    <Badge tone={tone}>
                                      {batch.recalled
                                        ? 'Recalled'
                                        : expired
                                          ? 'Expired'
                                          : batch.lowStock
                                            ? 'Low stock'
                                            : 'Expiring soon'}
                                    </Badge>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </Card>
                      </div>

                      <Card>
                        <SectionHeading
                          title="Incoming order queue"
                          detail="Accept, reject, prepare, mark ready, and assign delivery partners."
                          action={
                            <span className="text-xs text-slate-500">Latest 10 active orders</span>
                          }
                        />
                        {dashboard.incomingOrders.length === 0 ? (
                          <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                            No active orders are waiting for action.
                          </p>
                        ) : (
                          <>
                            <div className="hidden overflow-x-auto md:block">
                              <table className="w-full min-w-[700px] text-left text-sm">
                                <caption className="sr-only">Active pharmacy orders</caption>
                                <thead>
                                  <tr className="border-b border-slate-100 text-xs text-slate-500">
                                    <th className="pb-3 font-medium">Order</th>
                                    <th className="pb-3 font-medium">Placed</th>
                                    <th className="pb-3 font-medium">Prescription</th>
                                    <th className="pb-3 font-medium">Status</th>
                                    <th className="pb-3 font-medium">Payment</th>
                                    <th className="pb-3 text-right font-medium">Value</th>
                                    <th className="pb-3 text-right font-medium">Action</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {dashboard.incomingOrders.map((order) => {
                                    const action = orderAction(order.status);
                                    const key = order.fulfilmentId || order.id;
                                    return (
                                      <tr
                                        key={key}
                                        className="border-b border-slate-50 last:border-0"
                                      >
                                        <td className="py-3 font-mono text-xs text-slate-600">
                                          <div>#{order.id.slice(0, 8).toUpperCase()}</div>
                                          <div className="text-[10px] text-slate-400">
                                            F: {order.fulfilmentId.slice(0, 8)}
                                          </div>
                                        </td>
                                        <td className="py-3 text-xs text-slate-500">
                                          {new Date(order.createdAt).toLocaleString('en-IN', {
                                            timeZone: 'Asia/Kolkata',
                                            dateStyle: 'medium',
                                            timeStyle: 'short',
                                          })}
                                        </td>
                                        <td className="py-3">
                                          {order.rxRequired ? (
                                            <button
                                              type="button"
                                              onClick={() => setTab('prescriptions')}
                                              className="hover:opacity-80"
                                            >
                                              <Badge tone="amber">Review Rx</Badge>
                                            </button>
                                          ) : (
                                            <span className="text-slate-500">Not required</span>
                                          )}
                                        </td>
                                        <td className="py-3">
                                          <StatusBadge status={order.status} />
                                        </td>
                                        <td className="py-3">
                                          <Badge
                                            tone={
                                              order.paymentMethod === 'COD'
                                                ? order.paymentStatus === 'PAID'
                                                  ? 'green'
                                                  : 'amber'
                                                : order.paymentStatus === 'PAID'
                                                  ? 'green'
                                                  : 'slate'
                                            }
                                          >
                                            {order.paymentMethod === 'COD'
                                              ? order.paymentStatus === 'PAID'
                                                ? 'COD · Paid'
                                                : 'COD · Pay on delivery'
                                              : `UPI · ${order.paymentStatus.toLowerCase()}`}
                                          </Badge>
                                        </td>
                                        <td className="py-3 text-right tabular-nums">
                                          {rupees(order.totalPaise)}
                                        </td>
                                        <td className="py-3 text-right">
                                          {action ? (
                                            <div className="flex justify-end gap-2">
                                              <Button
                                                disabled={busyOrder === order.fulfilmentId}
                                                onClick={() =>
                                                  void act(order.id, order.fulfilmentId, action.step)
                                                }
                                              >
                                                {busyOrder === order.fulfilmentId
                                                  ? 'Saving…'
                                                  : action.label}
                                              </Button>
                                              {order.status === 'AWAITING_PHARMACY' && (
                                                <Button
                                                  variant="danger"
                                                  disabled={busyOrder === order.fulfilmentId}
                                                  onClick={() =>
                                                    void act(order.id, order.fulfilmentId, 'reject')
                                                  }
                                                >
                                                  Reject
                                                </Button>
                                              )}
                                            </div>
                                          ) : order.status === 'READY_FOR_DISPATCH' ? (
                                            deliveryAssignment(order)
                                          ) : (
                                            <span className="text-xs text-slate-500">No action</span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                            <ul className="space-y-3 md:hidden">
                              {dashboard.incomingOrders.map((order) => {
                                const action = orderAction(order.status);
                                return (
                                  <li
                                    key={order.fulfilmentId || order.id}
                                    className="rounded-md border border-border p-3"
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div>
                                        <p className="font-mono text-xs text-slate-500">
                                          Order {order.id.slice(0, 8).toUpperCase()}
                                        </p>
                                        <p className="mt-1 font-medium">
                                          {rupees(order.totalPaise)}
                                        </p>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {order.paymentMethod && (
                                          <Badge
                                            tone={order.paymentMethod === 'COD' ? 'amber' : 'blue'}
                                          >
                                            {order.paymentMethod === 'COD' ? 'COD' : 'UPI'}
                                          </Badge>
                                        )}
                                        <StatusBadge status={order.status} />
                                      </div>
                                    </div>
                                    <p className="mt-2 text-xs text-slate-500">
                                      {order.rxRequired
                                        ? 'Prescription review required'
                                        : 'No prescription required'}
                                      {' · '}
                                      {order.paymentMethod === 'COD'
                                        ? order.paymentStatus === 'PAID'
                                          ? 'COD (collected)'
                                          : 'COD (collect on delivery)'
                                        : `UPI (${order.paymentStatus.toLowerCase()})`}
                                    </p>
                                    {action && (
                                      <div className="mt-3 flex gap-2">
                                        <Button
                                          className="flex-1"
                                          disabled={busyOrder === order.fulfilmentId}
                                          onClick={() =>
                                            void act(order.id, order.fulfilmentId, action.step)
                                          }
                                        >
                                          {busyOrder === order.fulfilmentId
                                            ? 'Saving…'
                                            : action.label}
                                        </Button>
                                        {order.status === 'AWAITING_PHARMACY' && (
                                          <Button
                                            variant="danger"
                                            disabled={busyOrder === order.fulfilmentId}
                                            onClick={() =>
                                              void act(order.id, order.fulfilmentId, 'reject')
                                            }
                                          >
                                            Reject
                                          </Button>
                                        )}
                                      </div>
                                    )}
                                    {order.status === 'READY_FOR_DISPATCH' && (
                                      <div className="mt-3">{deliveryAssignment(order)}</div>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          </>
                        )}
                      </Card>
                    </>
                  );
                }}
              </Async>

              <Card>
                <SectionHeading
                  title="Recent order outcomes"
                  detail="Prescription review state and notes for orders belonging to your pharmacy."
                  action={
                    canWhatsapp ? (
                      <button
                        type="button"
                        onClick={() => setTab('whatsapp')}
                        className="text-sm font-medium text-brand-700 underline"
                      >
                        WhatsApp settings
                      </button>
                    ) : undefined
                  }
                />
                <Async
                  s={recentOrders}
                  empty={(orders) => orders.length === 0}
                  emptyTitle="No pharmacy orders yet"
                  emptyHint="Orders placed with your pharmacy will appear here."
                >
                  {(orders) => (
                    <ul className="divide-y divide-slate-100">
                      {orders.slice(0, 15).map((order) => (
                        <li
                          key={order.fulfilmentId || order.id}
                          className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-mono text-xs text-slate-600">
                                Order #{order.id.slice(0, 8).toUpperCase()} · Fulfilment{' '}
                                {order.fulfilmentId.slice(0, 8)}
                              </p>
                              {order.isSplitOrder && <Badge tone="blue">Split fulfilment</Badge>}
                            </div>
                            <p className="text-xs text-slate-500">
                              {new Date(order.createdAt).toLocaleString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}
                              {' · '}
                              Medicine subtotal:{' '}
                              <strong className="tabular-nums text-ink">
                                {rupees(order.medicineSubtotalPaise ?? order.totalPaise ?? '0')}
                              </strong>
                              {order.customerAddress
                                ? ` · ${order.customerAddress.city} ${order.customerAddress.pincode}`
                                : ''}
                            </p>
                            {order.items && order.items.length > 0 && (
                              <p className="text-xs text-ink">
                                Allocated:{' '}
                                {order.items
                                  .map((i) => `${i.quantity}× ${i.medicineName}`)
                                  .join(', ')}
                              </p>
                            )}
                            {order.prescriptionStatus && (
                              <p className="text-xs text-slate-700">
                                Prescription review:{' '}
                                {order.prescriptionStatus.replaceAll('_', ' ').toLowerCase()}
                              </p>
                            )}
                            {order.prescriptionReviewReason && (
                              <p className="text-xs text-red-800">
                                Review note: {order.prescriptionReviewReason}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {order.paymentMethod && (
                              <Badge tone={order.paymentMethod === 'COD' ? 'amber' : 'blue'}>
                                {order.paymentMethod === 'COD' ? 'COD' : 'UPI'}
                              </Badge>
                            )}
                            <StatusBadge status={order.fulfilmentStatus || order.status} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Async>
              </Card>
            </div>
          )}

          {activeTab === 'inventory' && canInventory && (
            <InventoryPanel enabled={canInventory} onChanged={refreshOverview} />
          )}

          {activeTab === 'prescriptions' && canRxReview && (
            <PrescriptionReviewPanel enabled={canRxReview} onChanged={refreshOverview} />
          )}

          {activeTab === 'payments' && canPayments && (
            <PaymentProofReviewPanel enabled={canPayments} />
          )}

          {activeTab === 'listings' && canListings && <ListingsPanel enabled={canListings} />}

          {activeTab === 'earnings' && canEarnings && <EarningsAuditPanel enabled={canEarnings} />}

          {activeTab === 'whatsapp' && canWhatsapp && (
            <WhatsappPanel enabled={canWhatsapp} onOpenOrders={() => setTab('overview')} />
          )}

          {activeTab === 'profile' && canProfile && <ProfileStaffPanel enabled={canProfile} />}
        </div>
      )}
    </>
  );
}

export default function PharmacyDashboard() {
  return (
    <Suspense fallback={<Skeleton />}>
      <PharmacyDashboardInner />
    </Suspense>
  );
}
