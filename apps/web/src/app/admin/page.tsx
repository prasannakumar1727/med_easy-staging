'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  MetricCard,
  Notice,
  SectionHeading,
  Skeleton,
} from '@/components/ui';

interface Overview {
  registeredCustomers: number;
  verifiedPharmacies: number;
  pendingPharmacies: number;
  activeOrders: number;
  pendingPrescriptionReviews: number;
  rxReviewsToday: number;
  lowStockBatches: number;
  expiredBatches: number;
  activeDeliveries: number;
  unassignedDeliveries: number;
}
interface Pharmacy {
  id: string;
  name: string;
  city: string;
  verificationStatus: string;
  licenseNumber: string | null;
  licenseVerified: boolean;
}
interface AuditEvent {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
}
interface SecurityEvent {
  type: string;
  createdAt: string;
}
const ist = (date: string) =>
  new Date(date).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export default function AdminDashboard() {
  const me = useMe();
  const isAdmin = Boolean(
    me?.roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN'),
  );
  const overview = useApi<Overview>(isAdmin ? '/admin/overview' : null);
  const pharmacies = useApi<Pharmacy[]>(isAdmin ? '/admin/pharmacies/pending' : null);
  const audit = useApi<AuditEvent[]>(isAdmin ? '/admin/audit?page=1' : null);
  const security = useApi<SecurityEvent[]>(isAdmin ? '/admin/security-events' : null);
  const [error, setError] = useState<Error | null>(null);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');

  const decide = async (pharmacy: Pharmacy, decision: 'VERIFIED' | 'REJECTED') => {
    const verb = decision === 'VERIFIED' ? 'verify' : 'reject';
    if (!window.confirm(`${verb[0].toUpperCase()}${verb.slice(1)} ${pharmacy.name}?`)) return;
    setError(null);
    setNotice('');
    setBusyId(pharmacy.id);
    try {
      await api(`/admin/pharmacies/${pharmacy.id}/verify`, {
        method: 'POST',
        body: { decision },
      });
      setNotice(`${pharmacy.name} ${decision === 'VERIFIED' ? 'verified' : 'rejected'}.`);
      pharmacies.reload();
      overview.reload();
      audit.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to update pharmacy status.'));
    } finally {
      setBusyId('');
    }
  };

  const activity = [
    ...(audit.data ?? []).map((event) => ({
      id: event.id,
      when: event.createdAt,
      kind: 'Audit',
      title: event.action.replaceAll('.', ' '),
      detail: event.entityType,
    })),
    ...(security.data ?? []).map((event, index) => ({
      id: `security-${index}-${event.createdAt}`,
      when: event.createdAt,
      kind: 'Security',
      title: event.type.replaceAll('_', ' '),
      detail: 'Security event recorded',
    })),
  ]
    .sort((a, b) => Date.parse(b.when) - Date.parse(a.when))
    .slice(0, 8);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md bg-pine p-4 text-white">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Admin Control Tower
          </p>
          <h1 className="mt-0.5 font-headings text-2xl font-bold text-white">
            Platform Operations
          </h1>
          <p className="mt-1 text-xs text-white/80">
            Live overview of marketplace activity, pharmacy verification, and compliance workload.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {overview.data && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Live database data
            </span>
          )}
          {isAdmin && !me?.readOnly && (
          <button
            type="button"
            onClick={async () => {
              setError(null);
              setNotice('');
              try {
                const res = await api<{ processed: number; sent: number }>(
                  '/admin/jobs/refill-reminders',
                  { method: 'POST' },
                );
                setNotice(
                  `Refill reminder check completed: ${res.processed} due, ${res.sent} recorded.`,
                );
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause : new Error('Unable to trigger reminder job.'),
                );
              }
            }}
            className="rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-pine hover:bg-mist"
          >
            Run Refill Reminders
          </button>
          )}
        </div>
      </div>
      {error && <ErrorBox error={error} />}
      {me?.readOnly && (
        <Notice>
          Read-only demo: you can view platform data. Approving pharmacies and running jobs need a
          full administrator account.
        </Notice>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}
      {me === undefined ? (
        <Skeleton />
      ) : !isAdmin ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Admin account required</p>
          <p className="text-sm text-inksoft">
            Sign in with a platform or compliance admin account (MFA required) to view operations.
          </p>
          <Link
            href="/login"
            className="mt-2 inline-block rounded-xl bg-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-pine"
          >
            Sign in
          </Link>
        </Card>
      ) : (
        <>

      <Async s={overview}>
        {(data) => (
          <>
            <section
              aria-label="Marketplace overview"
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <MetricCard
                label="Registered customers"
                value={data.registeredCustomers.toLocaleString('en-IN')}
                detail="Active customer accounts"
              />
              <MetricCard
                label="Verified pharmacies"
                value={data.verifiedPharmacies}
                detail={`${data.pendingPharmacies} pending verification`}
              />
              <MetricCard
                label="Active orders"
                value={data.activeOrders}
                detail="Across all order stages"
                accent
              />
              <MetricCard
                label="Prescription reviews today"
                value={data.rxReviewsToday}
                detail={`${data.pendingPrescriptionReviews} awaiting review`}
              />
            </section>
            <section
              aria-label="Inventory and delivery monitoring"
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <MetricCard
                label="Low-stock batches"
                value={data.lowStockBatches}
                detail="Five or fewer available units"
              />
              <MetricCard
                label="Expired batches"
                value={data.expiredBatches}
                detail="Stock not yet fully consumed"
              />
              <MetricCard
                label="Active deliveries"
                value={data.activeDeliveries}
                detail="Assigned or picked up"
              />
              <MetricCard
                label="Unassigned deliveries"
                value={data.unassignedDeliveries}
                detail="Ready orders needing a partner"
              />
            </section>
          </>
        )}
      </Async>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.9fr)]">
        <div id="pharmacy-verification" className="scroll-mt-24">
          <Card>
            <SectionHeading
              title="Pending pharmacy verifications"
              detail="Verify licence records with the issuing authority before approving."
              action={
                pharmacies.data && (
                  <Badge tone={pharmacies.data.length ? 'amber' : 'green'}>
                    {pharmacies.data.length} pending
                  </Badge>
                )
              }
            />
            <Async s={pharmacies} empty={(rows) => rows.length === 0}>
              {(rows) => (
                <>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="w-full min-w-[620px] text-left text-sm">
                      <caption className="sr-only">Pharmacies awaiting verification</caption>
                      <thead className="text-xs text-slate-500">
                        <tr>
                          <th className="pb-2 font-medium">Pharmacy</th>
                          <th className="pb-2 font-medium">City</th>
                          <th className="pb-2 font-medium">Licence</th>
                          <th className="pb-2 font-medium">Status</th>
                          <th className="pb-2 text-right font-medium">Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((pharmacy) => (
                          <tr key={pharmacy.id} className="border-t border-slate-100">
                            <td className="py-3 font-medium text-slate-800">{pharmacy.name}</td>
                            <td className="py-3 text-slate-600">{pharmacy.city}</td>
                            <td className="py-3 font-mono text-xs text-slate-600">
                              {pharmacy.licenseNumber ?? 'Not provided'}
                            </td>
                            <td className="py-3">
                              <Badge tone={pharmacy.licenseVerified ? 'green' : 'amber'}>
                                {pharmacy.licenseVerified ? 'Licence verified' : 'Review required'}
                              </Badge>
                            </td>
                            <td className="py-3">
                              <div className="flex justify-end gap-2">
                                <Button
                                  disabled={me?.readOnly || busyId === pharmacy.id || !pharmacy.licenseVerified}
                                  onClick={() => void decide(pharmacy, 'VERIFIED')}
                                  aria-label={`Verify ${pharmacy.name}`}
                                >
                                  Verify
                                </Button>
                                <Button
                                  variant="danger"
                                  disabled={me?.readOnly || busyId === pharmacy.id}
                                  onClick={() => void decide(pharmacy, 'REJECTED')}
                                  aria-label={`Reject ${pharmacy.name}`}
                                >
                                  Reject
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-3 sm:hidden">
                    {rows.map((pharmacy) => (
                      <div key={pharmacy.id} className="rounded-xl border border-slate-100 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium">{pharmacy.name}</p>
                            <p className="text-sm text-slate-500">{pharmacy.city}</p>
                          </div>
                          <Badge tone={pharmacy.licenseVerified ? 'green' : 'amber'}>
                            {pharmacy.licenseVerified ? 'Licence verified' : 'Review required'}
                          </Badge>
                        </div>
                        <p className="mt-2 font-mono text-xs text-slate-500">
                          {pharmacy.licenseNumber ?? 'Licence not provided'}
                        </p>
                        <div className="mt-3 flex gap-2">
                          <Button
                            className="flex-1"
                            disabled={me?.readOnly || busyId === pharmacy.id || !pharmacy.licenseVerified}
                            onClick={() => void decide(pharmacy, 'VERIFIED')}
                          >
                            Verify
                          </Button>
                          <Button
                            className="flex-1"
                            variant="danger"
                            disabled={me?.readOnly || busyId === pharmacy.id}
                            onClick={() => void decide(pharmacy, 'REJECTED')}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Async>
          </Card>
        </div>

        <Card>
          <SectionHeading
            title="Security & audit activity"
            detail="Recent access and administrative events."
            action={
              <Link href="/admin/audit" className="text-xs font-medium text-brand-700 underline">
                View audit log
              </Link>
            }
          />
          {audit.loading || security.loading ? (
            <div className="space-y-2" aria-label="Loading activity" aria-busy="true">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-14 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : audit.error || security.error ? (
            <ErrorBox
              error={audit.error ?? security.error ?? new Error('Unable to load recent activity.')}
            />
          ) : activity.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
              No audit or security events are available yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {activity.map((event) => (
                <li
                  key={event.id}
                  className="flex gap-3 rounded-lg border border-slate-100 bg-slate-50/60 p-3"
                >
                  <span
                    className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                      event.kind === 'Security' ? 'bg-amber-500' : 'bg-brand-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium capitalize text-slate-800">
                      {event.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {event.kind} · {event.detail} · {ist(event.when)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section aria-label="Administration links" className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/admin/orders"
          className="rounded-xl border border-slate-200 bg-white p-4 text-sm font-medium text-brand-700 shadow-sm hover:border-brand-200 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          Monitor orders <span aria-hidden="true">→</span>
        </Link>
        <Link
          href="/admin/security"
          className="rounded-xl border border-slate-200 bg-white p-4 text-sm font-medium text-brand-700 shadow-sm hover:border-brand-200 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          Review security events <span aria-hidden="true">→</span>
        </Link>
      </section>
        </>
      )}
    </>
  );
}
