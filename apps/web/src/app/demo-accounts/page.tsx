'use client';
import Link from 'next/link';
import { useApi } from '@/lib/hooks';
import {
  DispatchTruckIcon,
  InventoryBoxIcon,
  OverviewGridIcon,
  PharmacyBuildingIcon,
  RxBoxIcon,
  ShieldCheckIcon,
} from '@/components/icons/MedIcons';
import { ErrorBanner, StatusPill } from '@/components/common/MedUi';
import { Card, Skeleton } from '@/components/ui';

const ACCOUNTS = [
  {
    role: 'Customer',
    email: 'customer01@demo.medeasy.test',
    desc: 'Browse medicines, manage cart, upload prescriptions & track orders.',
    icon: OverviewGridIcon,
  },
  {
    role: 'Pharmacy Owner (Unified)',
    email: 'owner01@demo.medeasy.test',
    desc: 'All-in-one hub: orders, inventory & batches, Rx review, payments, listings, earnings, audit & WhatsApp.',
    icon: PharmacyBuildingIcon,
  },
  {
    role: 'Delivery Partner',
    email: 'delivery01@demo.medeasy.test',
    desc: 'View assigned drops, navigate to address, confirm pickup & delivery.',
    icon: DispatchTruckIcon,
  },
  {
    role: 'Platform Admin',
    email: 'admin@demo.medeasy.test',
    desc: 'Verify pharmacies, monitor orders, audit logs & security events (MFA).',
    icon: ShieldCheckIcon,
    mfa: true,
  },
  {
    role: 'Inventory Staff (Legacy)',
    email: 'inventory01@demo.medeasy.test',
    desc: 'Existing legacy account — opens Inventory & Batches tab inside the unified dashboard.',
    icon: InventoryBoxIcon,
  },
  {
    role: 'Pharmacist (Legacy)',
    email: 'pharmacist03@demo.medeasy.test',
    desc: 'Existing legacy account — opens Rx Review Desk tab inside the unified dashboard.',
    icon: RxBoxIcon,
  },
];

export default function DemoAccountsPage() {
  const demo = useApi<{ isDemo: boolean; sharedPasswordIsPublic?: boolean; readOnlyAdminEmail?: string | null }>('/system/demo-status');

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-pine p-6 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Interactive Demo Hub
            </p>
            <h1 className="mt-1 font-headings text-2xl font-bold text-white sm:text-3xl">
              Explore Med Easy by Role
            </h1>
            <p className="mt-1 text-sm text-white/80">
              Sign in with seeded synthetic accounts connected directly to the NestJS backend.
            </p>
          </div>
          <Link
            href="/"
            className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-pine hover:bg-mist"
          >
            Back to Storefront
          </Link>
        </div>
      </div>

      {demo.loading ? (
        <Skeleton />
      ) : demo.error ? (
        <ErrorBanner message={demo.error.message} />
      ) : !demo.data?.isDemo ? (
        <Card className="space-y-2 py-8 text-center">
          <h2 className="font-headings text-lg font-bold text-ink">Demo credentials unavailable</h2>
          <p className="text-sm text-inksoft">
            This server is not connected to the isolated demo dataset.
          </p>
        </Card>
      ) : (
        <>
          {demo.data.sharedPasswordIsPublic ? (
            <Card className="flex flex-wrap items-center justify-between gap-4 border-[#ead88f] bg-rxbg">
              <div>
                <StatusPill tone="rx" label="DEVELOPMENT ONLY" showDot={false} />
                <p className="mt-1.5 text-sm font-semibold text-rx">Shared seeded demo password</p>
                <p className="mt-0.5 text-xs text-rx/85">
                  Use only in the isolated local demo database.
                </p>
              </div>
              <code className="select-all rounded-xl border border-[#ead88f] bg-white px-4 py-2 font-mono text-base font-bold text-ink">
                DemoOnly-Reset-Me-2026!
              </code>
            </Card>
          ) : (
            <Card className="border-[#ead88f] bg-rxbg">
              <p className="text-sm font-semibold text-rx">Synthetic staging accounts</p>
              <p className="mt-0.5 text-xs text-rx/85">
                The password is private. Ask the project owner for access.
              </p>
            </Card>
          )}

          {demo.data.readOnlyAdminEmail && (
            <Card className="space-y-2">
              <h2 className="font-headings text-base font-bold text-ink">
                How to open the admin demo
              </h2>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-inksoft">
                <li>Select &ldquo;Sign in as Demo Admin (read-only)&rdquo; below.</li>
                <li>Enter the demo password that the project owner gave you.</li>
                <li>Leave the authenticator code box empty, then sign in.</li>
                <li>Use Control Tower and Order Monitoring to explore the sample data.</li>
              </ol>
              <p className="text-xs text-inksoft">
                This account can only view. Changes are refused, and other admin pages show a
                read-only message.
              </p>
            </Card>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ...ACCOUNTS,
              ...(demo.data.readOnlyAdminEmail
                ? [
                    {
                      role: 'Demo Admin (read-only)',
                      email: demo.data.readOnlyAdminEmail,
                      desc: 'View platform overview, orders and activity. No code needed; cannot change anything.',
                      icon: ShieldCheckIcon,
                      mfa: false,
                    },
                  ]
                : []),
            ].map((account) => {
              const Icon = account.icon;
              return (
                <Card key={account.email} className="flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
                        <Icon size={19} />
                      </div>
                      {account.mfa && <StatusPill tone="warning" label="MFA Required" showDot={false} />}
                    </div>
                    <div>
                      <h2 className="font-headings text-base font-bold text-ink">{account.role}</h2>
                      <p className="mt-1 text-xs text-inksoft">{account.desc}</p>
                    </div>
                    <p className="break-all rounded-lg bg-background px-2.5 py-1.5 font-mono text-xs text-ink">
                      {account.email}
                    </p>
                  </div>
                  <Link
                    href={`/login?email=${encodeURIComponent(account.email)}`}
                    className="inline-flex w-full items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-pine"
                  >
                    Sign in as {account.role}
                  </Link>
                </Card>
              );
            })}
          </div>

          <Card className="space-y-2">
            <h2 className="font-headings text-base font-bold text-ink">
              Admin Authenticator Code (TOTP)
            </h2>
            <p className="text-xs text-inksoft">
              The Platform Admin account (not the read-only demo admin) and other privileged accounts require a 6-digit RFC 6238 TOTP code from your configured
              authenticator app or local development seed configuration. TOTP secrets are never
              bundled in the web client.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
