'use client';
import { useEffect, useState } from 'react';
import { api } from './api';

/** A signed-out visitor's cart: listing ids and quantities only, kept in this browser. */
export interface GuestItem {
  listingId: string;
  quantity: number;
  pharmacy: string;
}

const KEY = 'medeasy:guest-cart';
export const CART_EVENT = 'medeasy:cart-changed';

export function readGuestCart(): GuestItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as GuestItem[];
    return Array.isArray(v)
      ? v.filter(
          (i) =>
            typeof i.listingId === 'string' &&
            Number.isInteger(i.quantity) &&
            i.quantity >= 1 &&
            i.quantity <= 20,
        )
      : [];
  } catch {
    return [];
  }
}

function write(items: GuestItem[]) {
  try {
    if (items.length) localStorage.setItem(KEY, JSON.stringify(items));
    else localStorage.removeItem(KEY);
  } catch {
    throw new Error('This browser is blocking storage. Sign in to use the cart.');
  }
  window.dispatchEvent(new Event(CART_EVENT));
}

export function setGuestItem(item: GuestItem) {
  const items = readGuestCart();
  if (items.some((i) => i.pharmacy !== item.pharmacy))
    throw new Error('All cart items must be from one pharmacy. Empty the cart to switch.');
  const at = items.findIndex((i) => i.listingId === item.listingId);
  if (at >= 0) items[at] = item;
  else if (items.length >= 30) throw new Error('Your cart is full.');
  else items.push(item);
  write(items);
}

export const removeGuestItem = (listingId: string) =>
  write(readGuestCart().filter((i) => i.listingId !== listingId));

let merging: Promise<number> | null = null;

/** Moves the guest cart into the signed-in account once. Resolves to the number of items skipped. */
export function mergeGuestCart(): Promise<number> {
  const items = readGuestCart();
  if (!items.length) return merging ?? Promise.resolve(0);
  merging ??= api<{ skipped: unknown[] }>('/cart/merge', {
    method: 'POST',
    body: { items: items.map(({ listingId, quantity }) => ({ listingId, quantity })) },
  })
    .then((r) => {
      write([]);
      return r.skipped.length;
    })
    .finally(() => {
      merging = null;
    });
  return merging;
}

/** For signed-in customers: `ready` turns true once any guest cart has been moved across. */
export function useGuestMerge(isCustomer: boolean) {
  const [state, set] = useState<{ ready: boolean; skipped: number; failed: boolean }>({
    ready: false,
    skipped: 0,
    failed: false,
  });
  useEffect(() => {
    if (!isCustomer) return;
    let live = true;
    // The CSRF token is restored by useMe before isCustomer can be true.
    mergeGuestCart()
      .then((skipped) => live && set({ ready: true, skipped, failed: false }))
      .catch(() => live && set({ ready: true, skipped: 0, failed: true }));
    return () => {
      live = false;
    };
  }, [isCustomer]);
  return state;
}
