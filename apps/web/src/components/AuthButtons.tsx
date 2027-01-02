'use client';
import Link from 'next/link';
import { useMe } from '@/lib/hooks';
import { AccountNavIcon } from '@/components/icons/MedIcons';

/** Top-right account control: sign in / create account for visitors, profile once signed in. */
export function AuthButtons() {
  const me = useMe();
  if (me === undefined) return <span className="h-8 w-8" aria-hidden="true" />;
  if (me)
    return (
      <Link
        href="/account"
        aria-label="Your account"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-white text-ink hover:bg-mist"
      >
        <AccountNavIcon size={16} />
      </Link>
    );
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Link
        href="/login"
        className="rounded bg-white px-2.5 py-1.5 text-xs font-semibold text-pine hover:bg-mist"
      >
        Sign in
      </Link>
      <Link
        href="/register"
        className="rounded border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
      >
        <span className="sm:hidden">Sign up</span>
        <span className="hidden sm:inline">Create account</span>
      </Link>
    </div>
  );
}
