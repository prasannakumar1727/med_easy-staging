'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@/lib/zodResolver';
import { z } from 'zod';
import { api, setCsrf } from '@/lib/api';
import { notifyAuthChanged } from '@/lib/hooks';
import { MedEasyMark, ShieldCheckIcon } from '@/components/icons/MedIcons';
import { ErrorBanner, getRoleHomeRoute } from '@/components/common/MedUi';
import { Button, Card, Field } from '@/components/ui';
import { GoogleButton } from '@/components/GoogleButton';
import { returnTo } from '@/lib/returnTo';

const GOOGLE_MESSAGES: Record<string, string> = {
  password_first:
    'An account with that email already exists. Sign in with your password, then link Google from your account page.',
  not_customer: 'Google sign-in is for customer accounts only. Use your email and password.',
  failed: 'Google sign-in did not complete. Try again or use your email and password.',
};

const schema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
  totp: z
    .string()
    .regex(/^\d{6}$/, 'Enter 6-digit code')
    .optional()
    .or(z.literal('')),
});
type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });
  const [err, setErr] = useState('');
  const router = useRouter();
  const [next, setNext] = useState('');

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const email = query.get('email');
    setNext(returnTo());
    setErr(GOOGLE_MESSAGES[query.get('oauth') ?? ''] ?? '');
    if (email) setValue('email', email, { shouldValidate: true });
  }, [setValue]);

  const onSubmit = async (v: FormValues) => {
    setErr('');
    try {
      const r = await api<{ roles: string[]; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: { ...v, totp: v.totp || undefined },
      });
      setCsrf(r.csrfToken);
      notifyAuthChanged();
      const back = r.roles.includes('CUSTOMER') ? returnTo() : '';
      router.push(back || getRoleHomeRoute(r.roles));
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to sign in.');
    }
  };

  return (
    <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-12 md:items-stretch">
      {/* Left Pine Brand Panel */}
      <div className="hidden flex-col justify-between rounded-2xl bg-pine p-8 text-white md:col-span-5 md:flex">
        <div className="space-y-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white">
            <MedEasyMark size={26} showDot={false} />
          </div>
          <h1 className="font-headings text-2xl font-bold leading-tight text-white">
            Clinical commerce, built for trust.
          </h1>
          <p className="text-sm leading-relaxed text-white/80">
            Sign in with your Med Easy account to order verified medicines, manage prescriptions,
            or access your pharmacy, delivery, or admin workspace.
          </p>
        </div>

        <div className="space-y-2.5 border-t border-white/15 pt-5 text-xs text-white/85">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon size={15} />
            <span>HttpOnly cookie session with CSRF protection</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheckIcon size={15} />
            <span>Role-based access enforced by the server</span>
          </div>
        </div>
      </div>

      {/* Right Sign In Form */}
      <Card className="space-y-5 p-6 sm:p-8 md:col-span-7">
        <div>
          <h2 className="font-headings text-2xl font-bold text-ink">Sign in to Med Easy</h2>
          <p className="mt-1 text-sm text-inksoft">
            Enter your account credentials to continue.
          </p>
        </div>

        <form method="post" className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
          <Field
            label="Email address"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            {...register('email')}
            error={errors.email?.message}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            {...register('password')}
            error={errors.password?.message}
          />
          <Field
            label="Authenticator code (full admins only; leave empty for demo accounts)"
            inputMode="numeric"
            placeholder="6-digit TOTP code"
            {...register('totp')}
            error={errors.totp?.message}
          />

          <ErrorBanner message={err} />

          <Button type="submit" disabled={isSubmitting} className="w-full py-3">
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <GoogleButton next={next || '/'} />

        <div className="space-y-2 border-t border-border pt-4 text-xs text-inksoft">
          <p>
            Forgot your password?{' '}
            <Link
              href="/forgot-password"
              className="font-semibold text-primary underline underline-offset-2"
            >
              Reset password
            </Link>
          </p>
          <p>
            New to Med Easy?{' '}
            <Link
              href={next ? `/register?next=${encodeURIComponent(next)}` : '/register'}
              className="font-semibold text-primary underline underline-offset-2">
              Create a customer account
            </Link>
          </p>
          <p>
            Exploring the demo environment?{' '}
            <Link
              href="/demo-accounts"
              className="font-semibold text-primary underline underline-offset-2"
            >
              View Demo Accounts &amp; Credentials
            </Link>
          </p>
        </div>
      </Card>
    </div>
  );
}
