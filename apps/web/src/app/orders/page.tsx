'use client';
import Link from 'next/link';
import { rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { ArrowRightIcon, BagIcon } from '@/components/icons/MedIcons';
import {
  formatDateTime,
  formatStatusLabel,
  getStatusTone,
  StatusPill,
} from '@/components/common/MedUi';
import { Async, Card, Skeleton } from '@/components/ui';

interface OrderSummary {
  id: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: 'UPI' | 'COD';
  totalPaise: string;
  createdAt: string;
  prescriptionStatus: string | null;
  prescriptionReviewReason: string | null;
}

export default function OrdersPage() {
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const s = useApi<OrderSummary[]>(isCustomer ? '/orders' : null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headings text-2xl font-bold text-ink">Your Orders</h1>
          <p className="mt-1 text-sm text-inksoft">
            Track deliveries, payment status, and pharmacist prescription notes.
          </p>
        </div>
        <Link
          href="/"
          className="rounded-xl border border-border bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-mist"
        >
          Order medicines
        </Link>
      </div>

      {me === undefined ? (
        <Skeleton />
      ) : !isCustomer ? (
        <Card className="space-y-3 py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-mist text-primary">
            <BagIcon size={22} />
          </div>
          <h2 className="font-headings text-lg font-bold text-ink">Customer account required</h2>
          <p className="mx-auto max-w-md text-sm text-inksoft">
            Order history is private to the customer who placed each order.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link
              href="/login"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-pine"
            >
              Sign in
            </Link>
            <Link
              href="/demo-accounts"
              className="rounded-xl border border-border bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-mist"
            >
              Demo Accounts
            </Link>
          </div>
        </Card>
      ) : (
        <Async
          s={s}
          empty={(d) => d.length === 0}
          emptyTitle="No orders yet"
          emptyHint={
            <>
              Browse medicines and place your first order.{' '}
              <Link href="/" className="font-semibold text-primary underline">
                Browse store
              </Link>
            </>
          }
        >
          {(list) => (
            <div className="space-y-3">
              {list.map((o) => (
                <Link
                  key={o.id}
                  href={`/orders/${o.id}`}
                  className="block rounded-xl border border-border bg-white p-4 transition-colors hover:border-primary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-ink">
                        #{o.id.slice(0, 8).toUpperCase()}
                      </span>
                      <StatusPill tone={getStatusTone(o.status)} label={formatStatusLabel(o.status)} />
                      {o.paymentMethod && (
                        <StatusPill
                          tone={o.paymentMethod === 'COD' ? 'info' : 'pending'}
                          label={o.paymentMethod === 'COD' ? 'COD' : 'UPI'}
                          showDot={false}
                        />
                      )}
                      <StatusPill
                        tone={getStatusTone(o.paymentStatus)}
                        label={`Payment: ${
                          o.paymentMethod === 'COD' && o.paymentStatus === 'PENDING'
                            ? 'Pay on delivery'
                            : formatStatusLabel(o.paymentStatus)
                        }`}
                        showDot={false}
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-headings text-base font-bold tabular-nums text-ink">
                        {rupees(o.totalPaise)}
                      </span>
                      <ArrowRightIcon size={15} className="text-primary" />
                    </div>
                  </div>

                  <p className="mt-2 text-xs text-inksoft">
                    Placed {formatDateTime(o.createdAt)}
                  </p>

                  {o.prescriptionStatus && (
                    <div className="mt-3 rounded-xl border border-border bg-background p-3 text-xs">
                      <span className="font-semibold text-ink">
                        Prescription: {formatStatusLabel(o.prescriptionStatus)}
                      </span>
                      {o.prescriptionReviewReason && (
                        <p className="mt-1 text-critical">
                          Pharmacist note: {o.prescriptionReviewReason}
                        </p>
                      )}
                    </div>
                  )}
                </Link>
              ))}
            </div>
          )}
        </Async>
      )}
    </div>
  );
}
