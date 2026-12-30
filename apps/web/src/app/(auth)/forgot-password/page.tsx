'use client';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Card, Field, Notice, PageHeading } from '@/components/ui';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [devToken, setDevToken] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    setDevToken(null);
    setBusy(true);
    try {
      const res = await api<{ accepted: boolean; message: string; devResetToken?: string }>(
        '/auth/forgot-password',
        { method: 'POST', body: { email: email.trim() } },
      );
      setMsg(res.message);
      if (res.devResetToken) setDevToken(res.devResetToken);
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : 'Unable to process recovery request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4 py-6">
      <PageHeading
        title="Reset password"
        description="Enter your registered email to request a single-use recovery link."
      />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Field
            label="Email address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
          />
          {err && <p role="alert" className="text-xs font-medium text-critical">{err}</p>}
          {msg && <p role="status" className="rounded bg-successbg p-3 text-xs text-success">{msg}</p>}
          {devToken && (
            <Notice>
              <strong>Development recovery token:</strong>{' '}
              <Link
                href={`/reset-password?token=${encodeURIComponent(devToken)}`}
                className="font-mono text-primary underline break-all"
              >
                Continue to reset password
              </Link>
              <span className="mt-1 block text-[11px] text-inksoft">
                Shown only in development/test when outbound email is not configured.
              </span>
            </Notice>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Requesting…' : 'Send recovery instructions'}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-inksoft">
          Remembered your password?{' '}
          <Link href="/login" className="font-semibold text-primary underline">
            Back to sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
