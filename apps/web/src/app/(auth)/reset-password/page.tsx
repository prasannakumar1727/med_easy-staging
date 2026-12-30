'use client';
import Link from 'next/link';
import { FormEvent, Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { Button, Card, Field, PageHeading } from '@/components/ui';

function ResetPasswordForm() {
  const params = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: { token: token.trim(), newPassword: password },
      });
      setDone(true);
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4 py-6">
      <PageHeading
        title="Choose a new password"
        description="Minimum 10 characters. All existing sessions will be signed out."
      />
      <Card>
        {done ? (
          <div className="space-y-3 text-center">
            <p className="rounded bg-successbg p-3 text-sm font-semibold text-success">
              Your password has been updated and all previous sessions were revoked.
            </p>
            <Link
              href="/login"
              className="inline-flex rounded bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-pine"
            >
              Sign in with new password
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field
              label="Recovery token"
              type="text"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
            <Field
              label="New password (min 10 chars)"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={10}
              required
            />
            {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Updating…' : 'Update password'}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}
