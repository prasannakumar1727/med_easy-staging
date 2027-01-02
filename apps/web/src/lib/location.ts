'use client';
import { useEffect, useState } from 'react';

const KEY = 'medeasy:pincode';
const EVENT = 'medeasy:pincode-changed';

/** Only the PIN code is remembered, and only after the customer chooses it. */
export function savePincode(pincode: string) {
  try {
    if (pincode) localStorage.setItem(KEY, pincode);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: pincode }));
}

export function usePincode() {
  const [pincode, set] = useState('');
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY) ?? '';
      if (/^\d{6}$/.test(saved)) set(saved);
    } catch {
      /* ignore */
    }
    const onChange = (e: Event) => set((e as CustomEvent<string>).detail);
    window.addEventListener(EVENT, onChange);
    return () => window.removeEventListener(EVENT, onChange);
  }, []);
  return pincode;
}
