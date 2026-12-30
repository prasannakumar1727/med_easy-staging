'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@/lib/zodResolver';
import { z } from 'zod';
import { api } from '@/lib/api';
import { ErrorBanner } from '@/components/common/MedUi';
import { Button, Card, Field, Notice } from '@/components/ui';

const schema = z.object({
  fullName: z.string().min(2, 'Enter your full name'),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(10, 'Password must be at least 10 characters'),
  acceptPrivacyNotice: z.literal(true, { error: 'Required to continue' }),
});
type FormValues = z.infer<typeof schema>;

export default function RegisterPage() {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });
  const [err, setErr] = useState('');
  const router = useRouter();

  const onSubmit = async (v: FormValues) => {
    setErr('');
    try {
      await api('/auth/register', { method: 'POST', body: v });
      router.push(`/login?email=${encodeURIComponent(v.email)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to create account.');
    }
  };

  return (
    <Card className="mx-auto max-w-md space-y-5 p-6 sm:p-8">
      <div>
        <h1 className="font-headings text-2xl font-bold text-ink">Create account</h1>
        <p className="mt-1 text-sm text-inksoft">
          Register as a customer to save addresses, upload prescriptions, and order medicines.
        </p>
      </div>

      <form className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Full name"
          placeholder="Your full name"
          {...register('fullName')}
          error={errors.fullName?.message}
        />
        <Field
          label="Email address"
          type="email"
          placeholder="you@example.com"
          {...register('email')}
          error={errors.email?.message}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="Minimum 10 characters"
          {...register('password')}
          error={errors.password?.message}
        />

        <label className="flex items-start gap-2.5 text-xs leading-relaxed text-inksoft">
          <input
            type="checkbox"
            className="mt-0.5 rounded border-border text-primary focus:ring-primary"
            {...register('acceptPrivacyNotice')}
          />
          <span>
            I have read and acknowledge the{' '}
            <Link className="font-semibold text-primary underline" href="/privacy">
              development draft privacy information
            </Link>
            . I understand it is not approved for real-data use.
          </span>
        </label>
        {errors.acceptPrivacyNotice && (
          <p role="alert" className="text-xs font-medium text-critical">
            {errors.acceptPrivacyNotice.message}
          </p>
        )}

        <ErrorBanner message={err} />

        <Button type="submit" disabled={isSubmitting} className="w-full py-3">
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>

      <Notice>
        Development only: use synthetic details. The privacy notice is a draft pending legal review.
      </Notice>

      <p className="text-center text-xs text-inksoft">
        Already registered?{' '}
        <Link className="font-semibold text-primary underline" href="/login">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
