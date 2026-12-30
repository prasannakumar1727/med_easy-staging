'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Card, Field, Notice, PageHeading } from '@/components/ui';

export default function PharmacyOnboardingPage() {
  const [form, setForm] = useState({
    pharmacyName: '',
    ownerName: '',
    email: '',
    phone: '',
    city: '',
    pincode: '',
    servicePincodes: '',
    licenseNumber: '',
    documentReference: '',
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
        '/onboarding/pharmacy',
        {
          method: 'POST',
          body: {
            ...form,
            servicePincodes: form.servicePincodes
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          },
        },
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
        title="Pharmacy Partner Onboarding"
        description="Register your licensed pharmacy and payout UPI ID. All applications and payout destinations require admin verification."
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
                label="Pharmacy name"
                value={form.pharmacyName}
                onChange={(e) => setForm({ ...form, pharmacyName: e.target.value })}
                required
              />
              <Field
                label="Owner / Representative name"
                value={form.ownerName}
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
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
              <Field
                label="Primary PIN code"
                maxLength={6}
                value={form.pincode}
                onChange={(e) =>
                  setForm({ ...form, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })
                }
                required
              />
            </div>
            <Field
              label="Serviceable PIN codes (comma-separated)"
              value={form.servicePincodes}
              onChange={(e) => setForm({ ...form, servicePincodes: e.target.value })}
              placeholder="600001, 600002"
              required
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Drug licence number"
                value={form.licenseNumber}
                onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })}
                required
              />
              <Field
                label="Verification document reference"
                value={form.documentReference}
                onChange={(e) => setForm({ ...form, documentReference: e.target.value })}
                placeholder="Licence copy reference / ID"
                required
              />
            </div>
            <Field
              label="Receiving UPI ID (complete VPA with @handle)"
              value={form.upiVpa}
              onChange={(e) => setForm({ ...form, upiVpa: e.target.value })}
              placeholder="pharmacyname@okicici"
              required
            />
            <Notice>
              Entering a UPI ID does not verify ownership. Your pharmacy receives 95% of eligible
              fulfilled medicine subtotals (delivery charges excluded) once both your licence and
              payout UPI are verified by an administrator.
            </Notice>
            {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
            <Button type="submit" disabled={busy}>
              {busy ? 'Submitting…' : 'Submit Pharmacy Application'}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
