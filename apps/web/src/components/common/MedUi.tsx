'use client';
import React from 'react';
import { CloseIcon, RxBoxIcon } from '@/components/icons/MedIcons';

export type PillTone = 'rx' | 'success' | 'warning' | 'critical' | 'info' | 'pending';

const PILL_TONES: Record<PillTone, string> = {
  rx: 'bg-rxbg text-rx border border-[#ead88f]',
  success: 'bg-successbg text-success',
  warning: 'bg-warningbg text-warning',
  critical: 'bg-criticalbg text-critical',
  info: 'bg-mist text-primary',
  pending: 'bg-muted text-inksoft',
};

export function StatusPill({
  tone = 'success',
  label,
  showDot = true,
  className = '',
}: {
  tone?: PillTone;
  label: string;
  showDot?: boolean;
  className?: string;
}) {
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-[11px] font-semibold ${PILL_TONES[tone]} ${className}`}
    >
      {showDot && <span className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function RxIllustrationCard({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`w-[104px] shrink-0 -rotate-2 select-none rounded-xl border border-border bg-white p-2 text-ink ${className}`}
    >
      <div className="flex flex-col gap-2 rounded-lg border border-dashed border-[#c8d4d0] p-2">
        <div className="flex items-center gap-1.5 text-primary">
          <RxBoxIcon size={15} />
          <span className="text-[12px] font-bold tracking-wide">Rx</span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-[#dce5e2]" />
        <div className="h-1.5 w-4/5 rounded-full bg-[#e9efed]" />
        <div className="h-1.5 w-3/5 rounded-full bg-[#dce5e2]" />
        <div className="pt-1 text-[10px] leading-tight text-inksoft">Dr. Rao · Verified</div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-md',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  widthClass?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-md border border-border bg-white ${widthClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || subtitle) && (
          <div className="flex items-center justify-between gap-3 border-b border-border bg-mist px-4 py-3">
            <div className="min-w-0">
              {title && <h2 className="font-headings text-base font-bold text-ink">{title}</h2>}
              {subtitle && <p className="text-xs text-inksoft">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded border border-border bg-white text-inksoft hover:text-ink"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function ErrorBanner({ message, className = '' }: { message?: string | null; className?: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className={`rounded-md border border-[#f0c7c5] bg-criticalbg px-4 py-3 text-sm text-critical ${className}`}
    >
      {message}
    </div>
  );
}

export function formatStatusLabel(status?: string | null): string {
  if (!status) return 'Unknown';
  return status
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getStatusTone(status?: string | null): PillTone {
  const s = (status ?? '').toUpperCase();
  if (['APPROVED', 'DELIVERED', 'PAID', 'READY_FOR_DISPATCH', 'VERIFIED', 'ACTIVE'].includes(s)) return 'success';
  if (['PREPARING', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'PICKED_UP', 'ASSIGNED'].includes(s)) return 'info';
  if (['AWAITING_PHARMACY', 'AWAITING_PRESCRIPTION_REVIEW', 'PENDING_PAYMENT', 'PENDING_REVIEW', 'PENDING', 'CLARIFICATION_REQUESTED', 'PAUSED', 'UNPAID'].includes(s)) return 'warning';
  if (['REJECTED', 'CANCELLED', 'SUSPENDED', 'FAILED', 'REFUNDED'].includes(s)) return 'critical';
  return 'pending';
}

export function getRoleHomeRoute(roles?: string[]): string {
  if (!roles || roles.length === 0) return '/';
  if (roles.includes('PLATFORM_ADMIN') || roles.includes('COMPLIANCE_ADMIN')) return '/admin';
  if (roles.includes('PHARMACY_OWNER') || roles.includes('PHARMACY_MANAGER')) return '/pharmacy';
  if (roles.includes('PHARMACIST')) return '/pharmacy?tab=prescriptions';
  if (roles.includes('INVENTORY_STAFF')) return '/pharmacy?tab=inventory';
  if (roles.includes('DELIVERY_PARTNER')) return '/delivery';
  return '/';
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
