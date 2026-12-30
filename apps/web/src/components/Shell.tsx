'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, clearCsrf } from '@/lib/api';
import { notifyAuthChanged, useApi, useCartSummary, useMe } from '@/lib/hooks';
import {
  AccountNavIcon,
  AuditIcon,
  BagIcon,
  CashRupeeIcon,
  CategoriesNavIcon,
  DispatchTruckIcon,
  HomeNavIcon,
  InventoryBoxIcon,
  MedEasyMark,
  OverviewGridIcon,
  PharmacyBuildingIcon,
  RefillIcon,
  RxBoxIcon,
  ShieldCheckIcon,
  SignOutIcon,
  WhatsAppChatIcon,
} from '@/components/icons/MedIcons';

type NavItem = { href: string; label: string; icon: string };

const STAFF_NAV: Record<string, NavItem[]> = {
  PHARMACY_OWNER: [
    { href: '/pharmacy', label: 'Pharmacy Owner Hub', icon: 'dashboard' },
  ],
  PHARMACY_MANAGER: [
    { href: '/pharmacy', label: 'Pharmacy Dashboard', icon: 'dashboard' },
  ],
  INVENTORY_STAFF: [
    { href: '/pharmacy?tab=inventory', label: 'Pharmacy Dashboard', icon: 'inventory' },
  ],
  PHARMACIST: [
    { href: '/pharmacy?tab=prescriptions', label: 'Pharmacy Dashboard', icon: 'prescription' },
  ],
  DELIVERY_PARTNER: [
    { href: '/delivery', label: 'Assigned Deliveries', icon: 'delivery' },
    { href: '/delivery/earnings', label: 'Earnings & Payout UPI', icon: 'earnings' },
  ],
  PLATFORM_ADMIN: [
    { href: '/admin', label: 'Control Tower', icon: 'dashboard' },
    { href: '/admin/settlements', label: 'Settlements & Payouts', icon: 'earnings' },
    { href: '/admin/reconciliation', label: 'Reconciliation & Ops', icon: 'audit' },
    { href: '/admin/support', label: 'Support Tickets', icon: 'message' },
    { href: '/admin/orders', label: 'Order Monitoring', icon: 'orders' },
    { href: '/admin/audit', label: 'Audit Activity', icon: 'audit' },
    { href: '/admin/security', label: 'Security Events', icon: 'security' },
  ],
  COMPLIANCE_ADMIN: [
    { href: '/admin', label: 'Control Tower', icon: 'dashboard' },
    { href: '/admin/settlements', label: 'Payout Verification', icon: 'earnings' },
    { href: '/admin/reconciliation', label: 'Reconciliation & Ops', icon: 'audit' },
    { href: '/admin/support', label: 'Support Tickets', icon: 'message' },
    { href: '/admin/audit', label: 'Audit Activity', icon: 'audit' },
    { href: '/admin/security', label: 'Security Events', icon: 'security' },
  ],
};

const ROLE_LABEL: Record<string, string> = {
  CUSTOMER: 'Customer',
  PHARMACY_OWNER: 'Pharmacy Owner',
  PHARMACY_MANAGER: 'Pharmacy Manager',
  INVENTORY_STAFF: 'Legacy Inventory',
  PHARMACIST: 'Legacy Pharmacist',
  DELIVERY_PARTNER: 'Delivery Partner',
  PLATFORM_ADMIN: 'Platform Admin',
  COMPLIANCE_ADMIN: 'Compliance Admin',
};

function StaffIcon({ name }: { name: string }) {
  switch (name) {
    case 'inventory':
      return <InventoryBoxIcon size={16} />;
    case 'catalogue':
      return <CategoriesNavIcon size={16} />;
    case 'message':
      return <WhatsAppChatIcon size={16} />;
    case 'pharmacy':
      return <PharmacyBuildingIcon size={16} />;
    case 'prescription':
      return <RxBoxIcon size={16} />;
    case 'delivery':
      return <DispatchTruckIcon size={16} />;
    case 'earnings':
      return <CashRupeeIcon size={16} />;
    case 'audit':
      return <AuditIcon size={16} />;
    case 'security':
      return <ShieldCheckIcon size={16} />;
    case 'orders':
      return <BagIcon size={16} />;
    case 'refills':
      return <RefillIcon size={16} />;
    default:
      return <OverviewGridIcon size={16} />;
  }
}

function isStaffWorkspacePath(pathname: string) {
  return (
    pathname.startsWith('/pharmacy') ||
    pathname.startsWith('/pharmacist') ||
    pathname.startsWith('/delivery') ||
    pathname.startsWith('/admin')
  );
}

function isFullBleedCustomerPage(pathname: string) {
  return pathname === '/' || pathname.startsWith('/medicine/');
}

function isAuthLikePage(pathname: string) {
  return (
    pathname === '/login' ||
    pathname === '/auth' ||
    pathname === '/register' ||
    pathname === '/demo-accounts' ||
    pathname === '/demo' ||
    pathname.startsWith('/onboarding')
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const cart = useCartSummary(isCustomer);
  const demo = useApi<{ isDemo: boolean }>('/system/demo-status');
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  const signOut = async () => {
    setSignOutError('');
    try {
      await api('/auth/logout', { method: 'POST' });
      clearCsrf();
      notifyAuthChanged();
      router.push('/login');
      router.refresh();
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Unable to sign out. Try again.');
    }
  };

  const demoBanner = demo.data?.isDemo ? (
    <div
      role="status"
      className="border-b border-[#ead88f] bg-rxbg px-4 py-1.5 text-center text-[11px] font-semibold text-rx"
    >
      DEMO ENVIRONMENT — synthetic data only. No real patient data, live bank payouts, or WhatsApp messages.
    </div>
  ) : null;

  // ── 1. STAFF OPERATIONS SHELL (exact Medeasy_frontend PharmacyLayout: WHITE sidebar + #083f3a mobile bar) ──
  if (isStaffWorkspacePath(pathname)) {
    const seen = new Set<string>();
    const roleLinks = (me ? me.roles.flatMap((role) => STAFF_NAV[role] ?? []) : []).filter(
      ({ href }) => !seen.has(href) && seen.add(href),
    );
    const links: NavItem[] = [
      ...roleLinks,
      { href: '/', label: 'Storefront', icon: 'dashboard' },
      { href: '/demo-accounts', label: 'Demo Accounts', icon: 'pharmacy' },
    ];
    const roleLabel = me?.roles.map((r) => ROLE_LABEL[r] ?? r).join(' · ') || 'Operations';
    const workspaceTitle = pathname.startsWith('/admin')
      ? 'Platform Admin'
      : pathname.startsWith('/delivery')
        ? 'Partner Console'
        : 'Pharmacy Owner Hub';

    const navList = (
      <nav aria-label={`${workspaceTitle} navigation`} className="flex flex-col gap-1">
        {links.map(({ href, label, icon }) => {
          const baseHref = href.split('?')[0];
          const active =
            baseHref === '/'
              ? false
              : baseHref === '/pharmacy' || baseHref === '/admin' || baseHref === '/delivery'
                ? pathname === baseHref
                : pathname === baseHref || pathname.startsWith(`${baseHref}/`);
          return (
            <Link
              key={`${href}-${label}`}
              href={href}
              aria-current={active ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
              className={`flex items-center gap-2.5 rounded px-3 py-2 text-xs font-semibold transition-colors duration-100 ${
                active
                  ? 'bg-secondary text-primary'
                  : 'text-inksoft hover:bg-mist hover:text-ink'
              }`}
            >
              <StaffIcon name={icon} />
              <span className="truncate">{label}</span>
            </Link>
          );
        })}
      </nav>
    );

    return (
      <div className="min-h-screen bg-background text-ink lg:flex">
        {/* Mobile #083f3a Top Bar (exact match to PharmacyLayout.jsx) */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-pine px-4 py-3 text-white lg:hidden">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-white">
              <MedEasyMark size={20} showDot={false} />
            </span>
            <span className="leading-tight">
              <span className="block font-headings text-sm font-bold text-white">Med Easy</span>
              <span className="block text-[11px] text-white/75">{workspaceTitle}</span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              className="rounded bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
            >
              {menuOpen ? 'Close' : 'Menu'}
            </button>
            {me && (
              <button
                type="button"
                onClick={signOut}
                aria-label="Sign out"
                className="rounded bg-white/15 p-1.5 text-white hover:bg-white/25"
              >
                <SignOutIcon size={15} />
              </button>
            )}
          </div>
        </header>

        {/* Crisp WHITE Desktop Sidebar (exact match to Medeasy_frontend PharmacyLayout.jsx) */}
        <aside
          className={`${
            menuOpen ? 'flex' : 'hidden'
          } w-full shrink-0 flex-col justify-between border-b border-border bg-white p-4 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:border-b-0 lg:border-r`}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-5">
            <div className="hidden items-center gap-2.5 border-b border-border pb-4 lg:flex">
              <MedEasyMark size={26} showDot={false} />
              <div className="leading-tight">
                <span className="block font-title text-sm font-bold text-ink">Med Easy</span>
                <span className="block text-[11px] text-inksoft">{workspaceTitle}</span>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{navList}</div>
          </div>

          <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
            {me ? (
              <>
                <div className="min-w-0">
                  <span className="block text-[11px] text-inksoft">{roleLabel}</span>
                  <span className="block truncate font-mono text-xs font-semibold text-ink">
                    ID · {me.userId.slice(0, 8)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex w-full items-center justify-center gap-2 rounded border border-border bg-mist px-3 py-1.5 text-xs font-semibold text-inksoft hover:text-ink"
                >
                  <SignOutIcon size={14} />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <Link
                href="/login"
                className="block rounded bg-primary px-3 py-2 text-center text-xs font-semibold text-white hover:bg-pine"
              >
                Sign In
              </Link>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {demoBanner}
          {signOutError && (
            <p role="alert" className="mx-4 mt-4 rounded border border-[#f0c7c5] bg-criticalbg p-3 text-xs text-critical lg:mx-6">
              {signOutError}
            </p>
          )}
          <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 px-4 py-5 lg:px-6">
            {children}
          </main>
          <footer className="border-t border-border bg-white px-4 py-3 text-center text-[11px] text-inksoft">
            Med Easy Clinical Operations · Synthetic demo environment
          </footer>
        </div>
      </div>
    );
  }

  // ── 2. AUTH, ONBOARDING & DEMO HUB SHELL ───────────────────────────────────
  if (isAuthLikePage(pathname)) {
    return (
      <div className="flex min-h-screen flex-col bg-background text-ink">
        {demoBanner}
        <header className="border-b border-white/10 bg-pine text-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 md:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-white">
                <MedEasyMark size={20} showDot={false} />
              </span>
              <span className="leading-tight">
                <span className="block font-headings text-sm font-bold text-white">Med Easy</span>
                <span className="block text-[11px] text-white/75">Pharmacy, minus the wait</span>
              </span>
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/onboarding/pharmacy"
                className="hidden rounded border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 sm:inline-block"
              >
                Partner Pharmacy
              </Link>
              <Link
                href="/onboarding/delivery"
                className="hidden rounded border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 sm:inline-block"
              >
                Rider Signup
              </Link>
              <Link
                href="/demo-accounts"
                className="rounded border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                Demo Accounts
              </Link>
              <Link
                href="/"
                className="rounded bg-white px-3 py-1.5 text-xs font-semibold text-pine hover:bg-mist"
              >
                Store
              </Link>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 md:px-6">{children}</main>
        <footer className="border-t border-border bg-white px-4 py-3 text-center text-[11px] text-inksoft">
          Licensed pharmacy marketplace · Pre-launch software
        </footer>
      </div>
    );
  }

  // ── 3. CUSTOMER STOREFRONT SHELL (exact Medeasy_frontend CustomerLayout) ───
  const fullBleed = isFullBleedCustomerPage(pathname);
  const mobileNav = [
    { href: '/', label: 'Home', icon: HomeNavIcon },
    { href: '/categories', label: 'Categories', icon: CategoriesNavIcon },
    { href: '/orders', label: 'Orders', icon: BagIcon, badge: cart.count > 0 ? cart.count : null },
    { href: me ? '/account' : '/login', label: 'Profile', icon: AccountNavIcon },
  ];

  const hasStaffRole = Boolean(me?.roles.some((r) => r !== 'CUSTOMER'));
  const firstStaffHref =
    me?.roles.includes('PLATFORM_ADMIN') || me?.roles.includes('COMPLIANCE_ADMIN')
      ? '/admin'
      : me?.roles.includes('PHARMACY_OWNER') || me?.roles.includes('PHARMACY_MANAGER')
        ? '/pharmacy'
        : me?.roles.includes('PHARMACIST')
          ? '/pharmacy?tab=prescriptions'
          : me?.roles.includes('INVENTORY_STAFF')
            ? '/pharmacy?tab=inventory'
            : me?.roles.includes('DELIVERY_PARTNER')
              ? '/delivery'
              : null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-ink">
      {demoBanner}

      {!fullBleed && (
        <header className="sticky top-0 z-30 border-b border-white/10 bg-pine text-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <Link
                href="/"
                aria-label="Med Easy Home"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white"
              >
                <MedEasyMark size={20} showDot={false} />
              </Link>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Link href="/" className="font-headings text-sm font-bold text-white">
                    Med Easy
                  </Link>
                  <span className="hidden items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white sm:inline-flex">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    32 min
                  </span>
                </div>
                <p className="truncate text-[11px] text-white/75">Pharmacy, minus the wait</p>
              </div>
            </div>

            <nav aria-label="Customer navigation" className="hidden items-center gap-1.5 md:flex">
              <Link href="/" className="rounded px-2.5 py-1.5 text-xs font-semibold text-white/85 hover:bg-white/10 hover:text-white">
                Home
              </Link>
              <Link
                href="/categories"
                className={`rounded px-2.5 py-1.5 text-xs font-semibold ${
                  pathname.startsWith('/categories') ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                Categories
              </Link>
              <Link
                href="/prescriptions"
                className={`rounded px-2.5 py-1.5 text-xs font-semibold ${
                  pathname.startsWith('/prescriptions') ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                Prescriptions
              </Link>
              <Link
                href="/orders"
                className={`rounded px-2.5 py-1.5 text-xs font-semibold ${
                  pathname.startsWith('/orders') ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                Orders
              </Link>
              <Link
                href="/refills"
                className={`rounded px-2.5 py-1.5 text-xs font-semibold ${
                  pathname.startsWith('/refills') ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                Refills
              </Link>
              {hasStaffRole && firstStaffHref && (
                <Link
                  href={firstStaffHref}
                  className="rounded border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                >
                  Workspace
                </Link>
              )}
              <Link
                href="/cart"
                className="relative ml-1 inline-flex items-center gap-1.5 rounded bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <BagIcon size={14} />
                <span>Cart</span>
                {cart.count > 0 && (
                  <span className="rounded-full bg-critical px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                    {cart.count}
                  </span>
                )}
              </Link>
              <Link
                href={me ? '/account' : '/login'}
                aria-label="Profile"
                className="flex h-8 w-8 items-center justify-center rounded bg-white text-ink hover:bg-mist"
              >
                <AccountNavIcon size={16} />
              </Link>
            </nav>

            <div className="flex items-center gap-2 md:hidden">
              <Link
                href="/cart"
                aria-label={`Cart with ${cart.count} items`}
                className="relative flex h-8 w-8 items-center justify-center rounded bg-white/10 text-white"
              >
                <BagIcon size={16} />
                {cart.count > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-critical px-1 text-[10px] font-bold tabular-nums text-white">
                    {cart.count}
                  </span>
                )}
              </Link>
              <Link
                href={me ? '/account' : '/login'}
                aria-label="Profile"
                className="flex h-8 w-8 items-center justify-center rounded bg-white text-ink"
              >
                <AccountNavIcon size={16} />
              </Link>
            </div>
          </div>
        </header>
      )}

      <div className={fullBleed ? 'w-full flex-1' : 'mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-5 pb-24 md:px-6 md:pb-12'}>
        {signOutError && (
          <p role="alert" className="mb-4 rounded border border-[#f0c7c5] bg-criticalbg p-3 text-xs text-critical">
            {signOutError}
          </p>
        )}
        {children}
      </div>

      <footer className="hidden border-t border-border bg-white px-4 py-3 text-center text-[11px] text-inksoft md:block">
        Licensed pharmacy · Bills with batch no. · No substitutions without consent ·{' '}
        <Link href="/onboarding/pharmacy" className="font-semibold text-primary hover:underline">
          Partner with us
        </Link>
        {' · '}
        <Link href="/onboarding/delivery" className="font-semibold text-primary hover:underline">
          Deliver with us
        </Link>
        {' · '}
        <Link href="/privacy" className="font-semibold text-primary hover:underline">
          Privacy
        </Link>
      </footer>

      {!pathname.startsWith('/medicine/') && (
        <nav
          aria-label="Primary mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 gap-1 border-t border-border bg-white px-2 pb-2 pt-0 md:hidden"
        >
          {mobileNav.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center gap-1 pb-1 pt-2 text-[12px] font-semibold transition-colors ${
                  active ? 'text-primary' : 'text-inksoft hover:text-ink'
                }`}
              >
                {active && <span className="absolute top-0 h-[3px] w-10 rounded-b-full bg-pine" />}
                <span className="relative">
                  <Icon size={20} active={active} />
                  {item.badge != null && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-critical px-1 text-[10px] font-bold tabular-nums text-white">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
