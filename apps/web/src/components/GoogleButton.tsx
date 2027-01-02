'use client';
import { useApi } from '@/lib/hooks';

/** Shown only when the server has Google credentials, so there is never a dead button. */
export function GoogleButton({ next, consent }: { next: string; consent?: boolean }) {
  const providers = useApi<{ google: boolean }>('/auth/providers');
  if (!providers.data?.google) return null;
  const query = new URLSearchParams({ next, ...(consent ? { consent: '1' } : {}) });
  return (
    <a
      href={`/api/v1/auth/google/start?${query}`}
      className="flex w-full items-center justify-center rounded border border-border bg-white px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
    >
      Continue with Google
    </a>
  );
}
