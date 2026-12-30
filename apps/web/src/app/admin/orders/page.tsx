'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { Async, Badge, Card, PageHeading, Skeleton, StatusBadge } from '@/components/ui';

interface AdminOrder {
  id: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: 'UPI' | 'COD';
  totalPaise: string;
  rxRequired: boolean;
  prescriptionStatus: string | null;
  prescriptionReviewReason: string | null;
  createdAt: string;
  pharmacyName: string;
  deliveryStatus: string | null;
  deliveryAssigned: boolean;
}

export default function AdminOrders() {
  const me = useMe();
  const canView = Boolean(me?.roles.includes('PLATFORM_ADMIN'));
  const state = useApi<AdminOrder[]>(canView ? '/admin/orders' : null);
  const [filter, setFilter] = useState('ALL');
  const rows = useMemo(
    () => (state.data ?? []).filter((order) => filter === 'ALL' || order.status === filter),
    [filter, state.data],
  );
  const statuses = Array.from(new Set((state.data ?? []).map((order) => order.status)));

  return (
    <>
      <PageHeading
        title="Order monitoring"
        description="Operational order state and payment status. Customer and prescription details are intentionally not shown here."
      />
      {me === undefined ? (
        <Skeleton />
      ) : !canView ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Platform admin account required</p>
          <Link href="/login" className="inline-block text-sm font-semibold text-primary underline">
            Sign in
          </Link>
        </Card>
      ) : (
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-slate-900">Recent orders</h2>
            <p className="mt-1 text-xs text-slate-500">Latest 100 orders from the database.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-600">Status</span>
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
            >
              <option value="ALL">All statuses</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {status.replaceAll('_', ' ').toLowerCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Async s={state} empty={(orders) => orders.length === 0}>
          {() =>
            rows.length === 0 ? (
              <p className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                No orders match this status.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <p className="mb-2 text-xs text-slate-500 sm:hidden">
                  Swipe horizontally to view all order details.
                </p>
                <table className="w-full min-w-[900px] text-left text-sm">
                  <caption className="sr-only">Recent orders</caption>
                  <thead>
                    <tr className="border-b border-slate-100 text-xs text-slate-500">
                      <th className="pb-3 font-medium">Order</th>
                      <th className="pb-3 font-medium">Pharmacy</th>
                      <th className="pb-3 font-medium">Status</th>
                      <th className="pb-3 font-medium">Payment</th>
                      <th className="pb-3 font-medium">Prescription</th>
                      <th className="pb-3 font-medium">Delivery</th>
                      <th className="pb-3 text-right font-medium">Total</th>
                      <th className="pb-3 text-right font-medium">Created (IST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((order) => (
                      <tr key={order.id} className="border-b border-slate-50 last:border-0">
                        <td className="py-3 font-mono text-xs text-slate-600">
                          {order.id.slice(0, 8).toUpperCase()}
                        </td>
                        <td className="py-3 font-medium text-slate-800">{order.pharmacyName}</td>
                        <td className="py-3">
                          <StatusBadge status={order.status} />
                        </td>
                        <td className="py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={order.paymentMethod === 'COD' ? 'amber' : 'blue'}>
                              {order.paymentMethod === 'COD' ? 'COD' : 'UPI'}
                            </Badge>
                            <Badge
                              tone={
                                order.paymentStatus === 'PAID'
                                  ? 'green'
                                  : ['FAILED', 'REFUNDED'].includes(order.paymentStatus)
                                    ? 'red'
                                    : 'amber'
                              }
                            >
                              {order.paymentMethod === 'COD' && order.paymentStatus === 'PENDING'
                                ? 'pay on delivery'
                                : order.paymentStatus.toLowerCase().replaceAll('_', ' ')}
                            </Badge>
                          </div>
                        </td>
                        <td className="py-3">
                          <div className="space-y-1">
                            {order.rxRequired ? (
                              <Badge
                                tone={
                                  order.prescriptionStatus === 'REJECTED'
                                    ? 'red'
                                    : order.prescriptionStatus === 'APPROVED'
                                      ? 'green'
                                      : 'amber'
                                }
                              >
                                {order.prescriptionStatus?.replaceAll('_', ' ').toLowerCase() ??
                                  'review required'}
                              </Badge>
                            ) : (
                              <span className="text-slate-500">Not required</span>
                            )}
                            {order.prescriptionReviewReason && (
                              <p className="max-w-48 text-xs text-red-800">
                                {order.prescriptionReviewReason}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="py-3">
                          {order.deliveryStatus ? (
                            <div className="space-y-1">
                              <StatusBadge status={order.deliveryStatus} />
                              <p className="text-[11px] text-slate-500">
                                {order.deliveryAssigned ? 'Partner assigned' : 'Unassigned'}
                              </p>
                            </div>
                          ) : (
                            <Badge tone="slate">Not assigned</Badge>
                          )}
                        </td>
                        <td className="py-3 text-right tabular-nums">{rupees(order.totalPaise)}</td>
                        <td className="py-3 text-right text-xs text-slate-500">
                          {new Date(order.createdAt).toLocaleString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Async>
      </Card>
      )}
    </>
  );
}
