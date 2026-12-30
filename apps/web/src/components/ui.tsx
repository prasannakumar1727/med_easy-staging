'use client';
import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, forwardRef } from 'react';
import { ApiError } from '@/lib/api';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

export function Button({
  variant = 'primary',
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'secondary';
}) {
  const v = {
    primary: 'bg-primary text-white border border-primary hover:bg-pine hover:border-pine',
    secondary: 'bg-secondary text-primary border border-secondary hover:bg-[#d3e4de]',
    ghost: 'bg-white text-ink border border-border hover:bg-mist hover:text-primary',
    danger: 'bg-critical text-white border border-critical hover:bg-[#931b21]',
  }[variant];
  return (
    <button
      {...p}
      className={cx(
        'inline-flex min-h-9 items-center justify-center gap-1.5 rounded px-3.5 py-2 text-xs font-semibold transition-colors duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45',
        v,
        className,
      )}
    />
  );
}

export const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('rounded-md border border-border bg-white p-4', className)}>{children}</div>
);

export function PageHeading({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-headings text-xl font-bold tracking-tight text-ink sm:text-2xl">
          {title}
        </h1>
        {description && <p className="mt-1 max-w-3xl text-xs text-inksoft">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SectionHeading({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h2 className="font-title text-sm font-bold text-ink">{title}</h2>
        {detail && <p className="mt-0.5 text-xs text-inksoft">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  detail,
  accent = false,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  accent?: boolean;
}) {
  return (
    <Card className="min-w-0 p-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-inksoft">{label}</p>
      <p
        className={`mt-1.5 font-headings text-2xl font-bold tabular-nums ${
          accent ? 'text-primary' : 'text-ink'
        }`}
      >
        {value}
      </p>
      {detail && <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>}
    </Card>
  );
}

export const Badge = ({
  children,
  tone = 'blue',
}: {
  children: ReactNode;
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'slate';
}) => {
  const t = {
    blue: 'bg-secondary text-primary',
    green: 'bg-successbg text-success',
    amber: 'bg-rxbg text-rx',
    red: 'bg-criticalbg text-critical',
    slate: 'bg-muted text-inksoft',
  }[tone];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-semibold',
        t,
      )}
    >
      {children}
    </span>
  );
};

export const StatusBadge = ({ status }: { status: string }) => (
  <Badge
    tone={
      status === 'DELIVERED' ||
      status === 'APPROVED' ||
      status === 'VERIFIED' ||
      status === 'PAID' ||
      status === 'SETTLED'
        ? 'green'
        : ['CANCELLED', 'REJECTED', 'FAILED', 'SUSPENDED', 'REVERSED'].includes(status)
          ? 'red'
          : status.startsWith('AWAITING') ||
              status.startsWith('PENDING') ||
              status === 'CLARIFICATION_REQUESTED'
            ? 'amber'
            : 'blue'
    }
  >
    <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
    {status.replaceAll('_', ' ').toLowerCase()}
  </Badge>
);

export const Field = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string }
>(function Field({ label, error, id, className, ...p }, ref) {
  const fid = id ?? `f-${label.replace(/\W/g, '')}`;
  return (
    <div className="space-y-1">
      <label htmlFor={fid} className="block text-xs font-semibold text-ink">
        {label}
      </label>
      <input
        id={fid}
        ref={ref}
        aria-invalid={!!error}
        aria-describedby={error ? `${fid}-e` : undefined}
        {...p}
        className={cx(
          'w-full rounded border border-border bg-white px-3 py-2 text-sm text-ink placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary',
          className,
        )}
      />
      {error && (
        <p id={`${fid}-e`} role="alert" className="text-xs font-medium text-critical">
          {error}
        </p>
      )}
    </div>
  );
});

export const Skeleton = () => (
  <div className="space-y-2.5" aria-busy="true" aria-label="Loading">
    {[0, 1, 2].map((i) => (
      <div key={i} className="h-16 animate-pulse rounded-md border border-border bg-white" />
    ))}
  </div>
);

export const Empty = ({ title, hint }: { title: string; hint?: ReactNode }) => (
  <Card className="py-8 text-center">
    <p className="font-title text-sm font-bold text-ink">{title}</p>
    {hint && <p className="mt-1 text-xs text-inksoft">{hint}</p>}
  </Card>
);

export const ErrorBox = ({ error }: { error: ApiError | Error }) =>
  error instanceof ApiError && error.code === 'DEMO_READ_ONLY' ? (
    <Notice>
      Restricted in the read-only demo. This section or action needs a full administrator account.
    </Notice>
  ) : (
    <div
      role="alert"
      className="rounded border border-[#f0c7c5] bg-criticalbg px-3.5 py-2.5 text-xs font-medium text-critical"
    >
      {error.message}
      {error instanceof ApiError && error.requestId && (
        <span className="mt-1 block text-[11px] opacity-80">Reference: {error.requestId}</span>
      )}
    </div>
  );

export const Notice = ({ children }: { children: ReactNode }) => (
  <div
    role="status"
    className="rounded border border-[#ead88f] bg-rxbg px-3.5 py-2.5 text-xs font-medium text-rx"
  >
    {children}
  </div>
);

/** Generic async-state wrapper: loading, error, empty, success. */
export function Async<T>({
  s,
  empty,
  emptyTitle,
  emptyHint,
  children,
}: {
  s: { data?: T; error?: ApiError; loading: boolean };
  empty?: (d: T) => boolean;
  emptyTitle?: string;
  emptyHint?: ReactNode;
  children: (d: T) => ReactNode;
}) {
  if (s.loading) return <Skeleton />;
  if (s.error) return <ErrorBox error={s.error} />;
  if (s.data === undefined) return null;
  if (empty?.(s.data)) return <Empty title={emptyTitle ?? 'Nothing here yet'} hint={emptyHint} />;
  return <>{children(s.data)}</>;
}
