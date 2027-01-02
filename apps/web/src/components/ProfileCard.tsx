'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { ErrorBanner } from '@/components/common/MedUi';
import { Button, Card, Field } from '@/components/ui';

interface Profile {
  email: string;
  fullName: string;
  phone: string | null;
  googleLinked: boolean;
}

export function ProfileCard() {
  const profile = useApi<Profile>('/account/profile');
  const providers = useApi<{ google: boolean }>('/auth/providers');
  const [form, setForm] = useState({ fullName: '', phone: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (profile.data)
      setForm({ fullName: profile.data.fullName, phone: profile.data.phone ?? '' });
  }, [profile.data]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await api('/account/profile', {
        method: 'PUT',
        body: { fullName: form.fullName.trim(), phone: form.phone.trim() || null },
      });
      setMessage('Profile saved');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save your profile.');
    }
  };

  const linkGoogle = async () => {
    setError('');
    try {
      const r = await api<{ url: string }>('/auth/google/link', { method: 'POST', body: {} });
      window.location.assign(r.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to link Google.');
    }
  };

  if (!profile.data) return <ErrorBanner message={profile.error?.message} />;
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-headings text-base font-bold text-ink">Your details</h2>
        <p className="text-xs text-inksoft">{profile.data.email}</p>
      </div>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Full name"
          value={form.fullName}
          onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          required
          minLength={2}
          maxLength={120}
        />
        <Field
          label="Phone (optional)"
          inputMode="tel"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d+]/g, '') })}
          maxLength={14}
        />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit">Save profile</Button>
          {profile.data.googleLinked ? (
            <span className="text-xs text-success">Google sign-in linked</span>
          ) : (
            providers.data?.google && (
              <Button type="button" variant="ghost" onClick={() => void linkGoogle()}>
                Link Google sign-in
              </Button>
            )
          )}
          {message && (
            <span role="status" className="text-xs text-success">
              {message}
            </span>
          )}
        </div>
      </form>
      <ErrorBanner message={error} />
    </Card>
  );
}
