'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Card, Field, Notice, PageHeading } from '@/components/ui';

export default function DeliveryOnboardingPage() {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    city: '',
    vehicleType: 'TWO_WHEELER',
    identityDocRef: '',
    upiVpa: '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<{ applicationId: string; upiVpaMasked: string | null } | null>(
    null,
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ applicationId: string; upiVpaMasked: string | null }>(
        '/onboarding/delivery',
        { method: 'POST', body: form },
      );
      setResult(r);
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to submit application.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeading
        title="Delivery Partner Onboarding"
        description="Register your contact details, identity reference, and payout UPI ID. Applications require admin verification."
      />

      {result ? (
        <Card className="space-y-3">
          <p className="font-title text-sm font-bold text-success">
            Application submitted for admin verification
          </p>
          <p className="text-xs text-inksoft">
            Application ID:{' '}
            <code className="rounded bg-background px-1.5 py-0.5 font-mono text-ink">
              {result.applicationId}
            </code>
          </p>
          <p className="text-xs text-inksoft">
            Registered Payout UPI (masked):{' '}
            <span className="font-mono font-semibold text-ink">{result.upiVpaMasked}</span>
          </p>
          <Link href="/" className="inline-block text-xs font-semibold text-primary underline">
            Return to storefront
          </Link>
        </Card>
      ) : (
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Full name"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                required
              />
              <Field
                label="Email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
              />
              <Field
                label="Phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+919876543210"
                required
              />
              <Field
                label="City"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-semibold text-ink">
                Vehicle type
                <select
                  value={form.vehicleType}
                  onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}
                  className="w-full rounded border border-border bg-white px-3 py-2 text-sm font-normal"
                >
                  <option value="BICYCLE">Bicycle</option>
                  <option value="TWO_WHEELER">Two-wheeler</option>
                  <option value="THREE_WHEELER">Three-wheeler</option>
                  <option value="VAN">Van</option>
                </select>
              </label>
              <Field
                label="Identity document reference"
                value={form.identityDocRef}
                onChange={(e) => setForm({ ...form, identityDocRef: e.target.value })}
                placeholder="DL / Govt ID ref (no secrets)"
                required
              />
            </div>
            <Field
              label="Receiving UPI ID (complete VPA with @handle)"
              value={form.upiVpa}
              onChange={(e) => setForm({ ...form, upiVpa: e.target.value })}
              placeholder="ridername@okicici"
              required
            />
            <Notice>
              Delivery partner payouts are separate from pharmacy commissions — the 5% pharmacy
              deduction is never deducted from your delivery earnings.
            </Notice>
            {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
            <Button type="submit" disabled={busy}>
              {busy ? 'Submitting…' : 'Submit Rider Application'}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
