'use client';
import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
  active?: boolean;
  strokeWidth?: number;
}

export function MedEasyMark({ size = 28, showDot = true, className = '' }: IconProps & { showDot?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect width="28" height="28" rx="6" fill="#0c5c53" />
      <path d="M14 7v14M7 14h14" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="square" />
      {showDot && <circle cx="20.5" cy="7.5" r="2" fill="#e1ece8" />}
    </svg>
  );
}

export function BackArrowIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M20 12 H4 M10 6 L4 12 L10 18" />
    </svg>
  );
}

export function BagIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M5.5 8 H18.5 L19.5 20 H4.5 Z" />
      <path d="M8.5 10 V6.5 A3.5 3.5 0 0 1 15.5 6.5 V10" />
    </svg>
  );
}

export function RxBoxIcon({ size = 18, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="1.5" />
      <path d="M8 17 V7 H11.5 A2.8 2.8 0 0 1 11.5 12.6 H8 M11 12.6 L16 17" />
    </svg>
  );
}

export function ClockIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5 V12 L15 13.8" />
    </svg>
  );
}

export function ShieldCheckIcon({ size = 18, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M12 3.5 L19 6 V11 C19 16 15.5 19.5 12 20.5 C8.5 19.5 5 16 5 11 V6 Z" />
      <path d="M9 11.5 L11.5 14 L15.2 10" />
    </svg>
  );
}

export function CapsuleIcon({ size = 34, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="4" y="9" width="16" height="7" rx="3.5" transform="rotate(-35 12 12)" />
      <path d="M9.8 9.2 L14.5 15.2" />
    </svg>
  );
}

export function MinusSquareIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M5 12 H19" />
    </svg>
  );
}

export function PlusSquareIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M12 5 V19 M5 12 H19" />
    </svg>
  );
}

export function SquareCheckIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M4.5 12.5 L10 18 L19.5 6.5" />
    </svg>
  );
}

export function LocationPinIcon({ size = 12, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M12 21s-6-5.3-6-10a6 6 0 1112 0c0 4.7-6 10-6 10z" />
      <circle cx="12" cy="11" r="2" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 12, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function SearchIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

export function UploadIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M12 16V4M12 4l-4 4M12 4l4 4" />
      <path d="M4 17v2h16v-2" />
    </svg>
  );
}

export function WhatsAppChatIcon({ size = 18, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M21 11.5a8.5 8.5 0 01-12.4 7.5L3 20.5l1.5-5.3A8.5 8.5 0 1121 11.5z" />
    </svg>
  );
}

export function HomeNavIcon({ size = 18, active = false, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? '2' : '1.7'} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M3 10.5L12 3l9 7.5V21H15v-6H9v6H3V10.5z" />
    </svg>
  );
}

export function CategoriesNavIcon({ size = 18, active = false, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? '2' : '1.7'} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
    </svg>
  );
}

export function OrdersClipboardIcon({ size = 18, active = false, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? '2' : '1.7'} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M9 5H5v16h14V5h-4" />
      <rect x="9" y="3" width="6" height="4" />
      <path d="M9 12h6M9 16h4" />
    </svg>
  );
}

export function AccountNavIcon({ size = 18, active = false, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? '2' : '1.7'} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" />
    </svg>
  );
}

export function CameraIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M22 19H2V8h5l2-3h6l2 3h5v11z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

export function GalleryIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="3" y="3" width="18" height="18" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </svg>
  );
}

export function FileDocIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M14 2H4v20h16V8z" />
      <path d="M14 2v6h6" />
    </svg>
  );
}

export function CheckIcon({ size = 14, strokeWidth = 1.7, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M4.5 12.5 L10 18 L19.5 6.5" />
    </svg>
  );
}

export function AlertCircleIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4M12 16h.01" />
    </svg>
  );
}

export function CloseIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

export function OverviewGridIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="3" y="3" width="7" height="9" />
      <rect x="14" y="3" width="7" height="5" />
      <rect x="14" y="12" width="7" height="9" />
      <rect x="3" y="16" width="7" height="5" />
    </svg>
  );
}

export function InventoryBoxIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M21 8l-9-5-9 5v8l9 5 9-5V8z" />
      <path d="M3 8l9 5 9-5M12 13v9" />
    </svg>
  );
}

export function DispatchTruckIcon({ size = 16, active = false, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? '2' : '1.7'} strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M1 3h15v13H1z" />
      <path d="M16 8h4l3 3v5h-7V8z" />
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

export function PhoneIcon({ size = 15, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M22 16.9v3h-2.2a19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2V2H7l1 4.6-1.9 2.1a16 16 0 006 6l2.1-1.9L19 14z" />
    </svg>
  );
}

export function NavigateIcon({ size = 15, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <polygon points="3 11 22 2 13 21 11 13 3 11" />
    </svg>
  );
}

export function SignOutIcon({ size = 15, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M9 21H3V3h6" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </svg>
  );
}

export function TrashIcon({ size = 15, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
    </svg>
  );
}

export function MedicineIllustration({ form = 'tablet', size = 28, className = '' }: IconProps & { form?: string }) {
  if (/syrup|liquid|drops|spray|suspension|solution/i.test(form)) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
        <path d="M9 3h6v3H9zM8 6h8l1 3v12H7V9l1-3z" />
        <path d="M10 13h4M12 11v4" />
      </svg>
    );
  }
  return <CapsuleIcon size={size} className={className} />;
}

export function MicIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0014 0M12 18v3M8 21h8" />
    </svg>
  );
}

export function TruckIcon({ size = 14, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M1 4h14v12H1zM15 9h4l3 3v4h-7V9z" />
      <circle cx="5.5" cy="18" r="2" />
      <circle cx="18.5" cy="18" r="2" />
    </svg>
  );
}

export function HeartIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 20.5S4 15 4 9.5A4.5 4.5 0 0112 6.8a4.5 4.5 0 018 2.7C20 15 12 20.5 12 20.5z" />
    </svg>
  );
}

export function DropIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 3s6 7.2 6 11.5a6 6 0 11-12 0C6 10.2 12 3 12 3z" />
    </svg>
  );
}

export function LeafIcon({ size = 20, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M5 19C5 10 11 5 20 4c-1 9-6 15-15 15z" />
      <path d="M5 19l7-7" />
    </svg>
  );
}

export function ArrowRightIcon({ size = 15, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M4 12 H20 M14 6 L20 12 L14 18" />
    </svg>
  );
}

export function RefillIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M20 7v5h-5M4 17v-5h5M5.5 9A7 7 0 0 1 18 6l2 1M4 17l2 1a7 7 0 0 0 12.5-3" />
    </svg>
  );
}

export function CategoryIcon({ slug, size = 20, className = '' }: IconProps & { slug?: string }) {
  const s = (slug ?? '').toLowerCase();
  if (s.includes('syrup') || s.includes('liquid') || s.includes('cold') || s.includes('respir')) {
    return <MedicineIllustration form="syrup" size={size} className={className} />;
  }
  if (s.includes('cardiac') || s.includes('heart')) {
    return <HeartIcon size={size} className={className} />;
  }
  if (s.includes('diabet')) {
    return <DropIcon size={size} className={className} />;
  }
  if (s.includes('ayurved') || s.includes('herbal') || s.includes('vitamin') || s.includes('nutrition')) {
    return <LeafIcon size={size} className={className} />;
  }
  return <CapsuleIcon size={size} className={className} />;
}

export function AuditIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

export function PharmacyBuildingIcon({ size = 16, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <path d="M3 20h18M5 20V8l7-4 7 4v12M9 20v-6h6v6M12 9v3M10.5 10.5h3" />
    </svg>
  );
}

export function UpiPhoneIcon({ size = 18, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="6" y="2.5" width="12" height="19" rx="2" />
      <path d="M10 18h4M9.5 8.5l5 3-5 3" />
    </svg>
  );
}

export function CashRupeeIcon({ size = 18, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="2.5" y="5.5" width="19" height="13" rx="1.5" />
      <path d="M9 9h6M9 12h6M12.5 9c1.2 0 2 .7 2 1.5s-.8 1.5-2 1.5H10l3.5 3.5" />
    </svg>
  );
}

export function CopyIcon({ size = 14, className = '' }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" className={className}>
      <rect x="9" y="9" width="11" height="11" rx="1" />
      <path d="M5 15H4V4h11v1" />
    </svg>
  );
}
