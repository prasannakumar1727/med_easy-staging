'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, CartLine, rupees } from '@/lib/api';
import { CART_EVENT, readGuestCart, removeGuestItem, setGuestItem } from '@/lib/guestCart';
import { ErrorBanner, StatusPill } from '@/components/common/MedUi';
import { Card, Skeleton } from '@/components/ui';

/** The cart for signed-out visitors, priced live by the server. Checkout needs an account. */
export function GuestCart() {
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    const items = readGuestCart();
    if (!items.length) {
      setLines([]);
      return;
    }
    api<{ items: CartLine[] }>('/catalogue/guest-cart', {
      method: 'POST',
      body: { items: items.map(({ listingId, quantity }) => ({ listingId, quantity })) },
    })
      .then((d) => {
        // Drop anything that is no longer sold.
        const live = new Set(d.items.map((l) => l.listingId));
        items.filter((i) => !live.has(i.listingId)).forEach((i) => removeGuestItem(i.listingId));
        setLines(d.items);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(CART_EVENT, load);
    return () => window.removeEventListener(CART_EVENT, load);
  }, [load]);

  const change = (line: CartLine, quantity: number) =>
    setGuestItem({ listingId: line.listingId, quantity, pharmacy: line.pharmacy });

  if (error) return <ErrorBanner message={error} />;
  if (!lines) return <Skeleton />;
  if (!lines.length)
    return (
      <Card className="py-8 text-center text-sm text-inksoft">
        Your cart is empty.{' '}
        <Link href="/" className="font-semibold text-primary underline">
          Browse medicines
        </Link>
      </Card>
    );

  const subtotal = lines.reduce((s, l) => s + BigInt(l.pricePaise) * BigInt(l.quantity), 0n);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.85fr)]">
      <Card>
        <h2 className="mb-1 font-headings text-base font-bold text-ink">{lines[0].pharmacy}</h2>
        <ul className="divide-y divide-border">
          {lines.map((line) => (
            <li key={line.listingId} className="flex flex-wrap items-center gap-3 py-4">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-bold text-ink">{line.name}</p>
                <p className="text-xs tabular-nums text-inksoft">{rupees(line.pricePaise)} each</p>
                {line.requiresRx && <StatusPill tone="rx" label="Rx required" showDot={false} />}
                {!line.availableForSale && <StatusPill tone="critical" label="Insufficient stock" />}
              </div>
              <label className="text-xs text-inksoft">
                Qty{' '}
                <select
                  value={line.quantity}
                  onChange={(e) => change(line, Number(e.target.value))}
                  className="rounded border border-border bg-white py-1 text-sm"
                >
                  {Array.from(
                    { length: Math.max(line.quantity, Math.min(20, line.available)) },
                    (_, i) => (
                      <option key={i + 1}>{i + 1}</option>
                    ),
                  )}
                </select>
              </label>
              <span className="w-20 text-right font-bold tabular-nums text-ink">
                {rupees(BigInt(line.pricePaise) * BigInt(line.quantity))}
              </span>
              <button
                type="button"
                onClick={() => removeGuestItem(line.listingId)}
                className="text-xs font-semibold text-critical underline"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="space-y-3">
        <div className="flex justify-between text-base font-bold text-ink">
          <span>Item subtotal</span>
          <span className="tabular-nums">{rupees(subtotal)}</span>
        </div>
        <p className="text-xs text-inksoft">
          Sign in to add a delivery address and pay. Your cart comes with you.
        </p>
        <Link
          href="/login?next=/cart"
          className="block rounded bg-primary py-3 text-center text-sm font-semibold text-white hover:bg-pine"
        >
          Sign in to check out
        </Link>
        <Link
          href="/register?next=/cart"
          className="block rounded border border-border py-3 text-center text-sm font-semibold text-ink hover:bg-mist"
        >
          Create account
        </Link>
      </Card>
    </div>
  );
}
