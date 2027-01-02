'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, CartLine, clearCsrf, Me, setCsrf } from './api';
import { mergeGuestCart, readGuestCart } from './guestCart';

const AUTH_CHANGED_EVENT = 'medeasy:auth-changed';
const CART_CHANGED_EVENT = 'medeasy:cart-changed';

export function notifyAuthChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function notifyCartChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ data?: T; error?: ApiError; loading: boolean }>({
    loading: !!path,
  });
  const reqIdRef = useRef(0);

  const load = useCallback(() => {
    const reqId = ++reqIdRef.current;
    if (!path) {
      set({ data: undefined, error: undefined, loading: false });
      return;
    }
    set((prev) => ({ ...prev, loading: true, error: undefined }));
    api<T>(path)
      .then((data) => {
        if (reqId === reqIdRef.current) set({ data, error: undefined, loading: false });
      })
      .catch((error: ApiError) => {
        if (reqId === reqIdRef.current) set({ data: undefined, error, loading: false });
      });
  }, [path]);

  useEffect(() => {
    const ref = reqIdRef;
    load();
    window.addEventListener(AUTH_CHANGED_EVENT, load);
    return () => {
      ref.current += 1;
      window.removeEventListener(AUTH_CHANGED_EVENT, load);
    };
  }, [load]);

  return { ...state, reload: load };
}

export function useMe() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const reqIdRef = useRef(0);

  const refresh = useCallback(() => {
    const reqId = ++reqIdRef.current;
    api<Me>('/auth/me')
      .then((data) => {
        if (reqId !== reqIdRef.current) return;
        // Re-sync CSRF token from the authoritative server session (fixes page reload / new tab 403 CSRF_INVALID).
        if (data.csrfToken) setCsrf(data.csrfToken);
        setMe(data);
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return;
        clearCsrf();
        setMe(null);
      });
  }, []);

  useEffect(() => {
    const ref = reqIdRef;
    refresh();
    window.addEventListener(AUTH_CHANGED_EVENT, refresh);
    return () => {
      ref.current += 1;
      window.removeEventListener(AUTH_CHANGED_EVENT, refresh);
    };
  }, [refresh]);

  return me;
}

export function useCartSummary(enabled: boolean) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const load = useCallback(() => {
    if (!enabled) {
      // Visitors see the count from the cart held in this browser.
      setLines(readGuestCart() as unknown as CartLine[]);
      return;
    }
    mergeGuestCart()
      .catch(() => 0)
      .then(() => api<{ items: CartLine[] }>('/cart'))
      .then((d) => setLines(d.items ?? []))
      .catch(() => setLines([]));
  }, [enabled]);
  useEffect(() => {
    load();
    window.addEventListener(CART_CHANGED_EVENT, load);
    window.addEventListener(AUTH_CHANGED_EVENT, load);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, load);
      window.removeEventListener(AUTH_CHANGED_EVENT, load);
    };
  }, [load]);
  const count = lines.reduce((sum, l) => sum + l.quantity, 0);
  return { lines, count, reload: load };
}
