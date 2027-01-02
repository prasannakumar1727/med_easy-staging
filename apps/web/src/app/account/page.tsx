'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { api, clearCsrf } from '@/lib/api';
import { notifyAuthChanged, useApi, useMe } from '@/lib/hooks';
import {
  AccountNavIcon,
  BagIcon,
  LocationPinIcon,
  RefillIcon,
  RxBoxIcon,
  SignOutIcon,
} from '@/components/icons/MedIcons';
import { ErrorBanner, getRoleHomeRoute } from '@/components/common/MedUi';
import { Button, Card, Field, Skeleton } from '@/components/ui';
import { ProfileCard } from '@/components/ProfileCard';

interface Address {
  id: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
}

export default function CustomerAccountPage() {
  const me = useMe();
  const router = useRouter();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const addresses = useApi<Address[]>(isCustomer ? '/addresses' : null);

  const [form, setForm] = useState({ line1: '', line2: '', city: '', pincode: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const addAddress = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setSaving(true);
    try {
      await api('/addresses', {
        method: 'POST',
        body: {
          line1: form.line1.trim(),
          line2: form.line2.trim() || undefined,
          city: form.city.trim(),
          pincode: form.pincode.trim(),
        },
      });
      setForm({ line1: '', line2: '', city: '', pincode: '' });
      addresses.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to save address.');
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
      clearCsrf();
      notifyAuthChanged();
      router.push('/login');
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to sign out.');
    }
  };

  if (me === undefined) return <Skeleton />;

  if (!me) {
    return (
      <Card className="mx-auto max-w-md space-y-3 py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-mist text-primary">
          <AccountNavIcon size={22} />
        </div>
        <h1 className="font-headings text-xl font-bold text-ink">Sign in to your account</h1>
        <p className="text-sm text-inksoft">
          Access saved addresses, orders, prescriptions, and refill reminders.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Link
            href="/login"
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-pine"
          >
            Sign in
          </Link>
          <Link
            href="/register"
            className="rounded-xl border border-border bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-mist"
          >
            Create account
          </Link>
        </div>
      </Card>
    );
  }

  const staffHref = me.roles.some((r) => r !== 'CUSTOMER') ? getRoleHomeRoute(me.roles) : null;

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-4 !bg-pine text-white border-pine">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-pine">
            <AccountNavIcon size={22} />
          </div>
          <div>
            <h1 className="font-headings text-xl font-bold text-white">My Account</h1>
            <p className="font-mono text-xs text-white/75">
              ID: {me.userId.slice(0, 8)} · {me.roles.map((r) => r.replaceAll('_', ' ')).join(', ')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {staffHref && (
            <Link
              href={staffHref}
              className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-pine hover:bg-mist"
            >
              Open Staff Workspace
            </Link>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
          >
            <SignOutIcon size={14} />
            Sign out
          </button>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/orders"
          className="flex items-center gap-3 rounded-2xl border border-border bg-white p-4 transition-colors hover:border-primary"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
            <BagIcon size={18} />
          </span>
          <div>
            <p className="font-bold text-ink">My Orders</p>
            <p className="text-xs text-inksoft">Track active &amp; past orders</p>
          </div>
        </Link>
        <Link
          href="/prescriptions"
          className="flex items-center gap-3 rounded-2xl border border-border bg-white p-4 transition-colors hover:border-primary"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
            <RxBoxIcon size={18} />
          </span>
          <div>
            <p className="font-bold text-ink">Prescriptions</p>
            <p className="text-xs text-inksoft">Saved Rx uploads &amp; status</p>
          </div>
        </Link>
        <Link
          href="/refills"
          className="flex items-center gap-3 rounded-2xl border border-border bg-white p-4 transition-colors hover:border-primary"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
            <RefillIcon size={18} />
          </span>
          <div>
            <p className="font-bold text-ink">Refill Reminders</p>
            <p className="text-xs text-inksoft">Manage chronic schedules</p>
          </div>
        </Link>
        <Link
          href="/support"
          className="flex items-center gap-3 rounded-xl border border-border bg-white p-4 transition-colors hover:border-primary"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
            <AccountNavIcon size={18} />
          </span>
          <div>
            <p className="font-bold text-ink">Support &amp; Alerts</p>
            <p className="text-xs text-inksoft">Complaints &amp; notifications</p>
          </div>
        </Link>
      </div>

      {isCustomer && <ProfileCard />}

      {isCustomer && (
        <div className="grid gap-5 md:grid-cols-2">
          <Card className="space-y-3">
            <div className="flex items-center gap-2 text-primary">
              <LocationPinIcon size={16} />
              <h2 className="font-headings text-base font-bold text-ink">Saved Addresses</h2>
            </div>
            {(addresses.data ?? []).length === 0 ? (
              <p className="text-xs text-inksoft">No saved delivery addresses yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {(addresses.data ?? []).map((a) => (
                  <li key={a.id} className="rounded-xl border border-border bg-background p-3 text-xs">
                    <p className="font-semibold text-ink">{a.line1}</p>
                    {a.line2 && <p className="text-inksoft">{a.line2}</p>}
                    <p className="text-inksoft">
                      {a.city}, {a.state} — {a.pincode}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-headings text-base font-bold text-ink">Add New Address</h2>
            <form onSubmit={addAddress} className="space-y-3">
              <Field
                label="Street address"
                value={form.line1}
                onChange={(e) => setForm({ ...form, line1: e.target.value })}
                required
              />
              <Field
                label="Apartment / Landmark (optional)"
                value={form.line2}
                onChange={(e) => setForm({ ...form, line2: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="City"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  required
                />
                <Field
                  label="PIN code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={form.pincode}
                  onChange={(e) =>
                    setForm({ ...form, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })
                  }
                  required
                />
              </div>
              <ErrorBanner message={err} />
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save Address'}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
