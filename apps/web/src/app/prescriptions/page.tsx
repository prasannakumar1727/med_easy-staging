'use client';
import Link from 'next/link';
import { useApi, useMe } from '@/lib/hooks';
import { CameraIcon, FileDocIcon, RxBoxIcon } from '@/components/icons/MedIcons';
import {
  formatDateTime,
  formatStatusLabel,
  getStatusTone,
  StatusPill,
} from '@/components/common/MedUi';
import { RxMessagesPanel } from '@/components/common/RxMessagesPanel';
import { Async, Card, Skeleton } from '@/components/ui';

interface Prescription {
  id: string;
  status: string;
  createdAt: string;
}

export default function SavedPrescriptionsPage() {
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const list = useApi<Prescription[]>(isCustomer ? '/prescriptions/mine' : null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headings text-2xl font-bold text-ink">Your Prescriptions</h1>
          <p className="mt-1 text-sm text-inksoft">
            Upload and track prescriptions reviewed by licensed pharmacists.
          </p>
        </div>
        <Link
          href="/prescriptions/upload"
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-white hover:bg-pine"
        >
          <CameraIcon size={15} />
          Upload Rx
        </Link>
      </div>

      {/* Pine CTA Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-pine p-5 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <RxBoxIcon size={22} />
          </div>
          <div>
            <p className="font-headings text-base font-bold text-white">
              Need to attach a new prescription?
            </p>
            <p className="text-xs text-white/80">
              JPEG, PNG, or PDF up to 5 MB. Private &amp; encrypted.
            </p>
          </div>
        </div>
        <Link
          href="/prescriptions/upload"
          className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-mist"
        >
          Upload Document
        </Link>
      </div>

      {me === undefined ? (
        <Skeleton />
      ) : !isCustomer ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Customer account required</p>
          <p className="text-sm text-inksoft">
            Sign in with a customer account to view and upload your prescriptions.
          </p>
          <Link
            href="/login"
            className="mt-2 inline-block rounded-xl bg-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-pine"
          >
            Sign in
          </Link>
        </Card>
      ) : (
        <Async
          s={list}
          empty={(d) => d.length === 0}
          emptyTitle="No prescriptions uploaded yet"
          emptyHint="Upload a prescription photo or PDF to order Rx medicines."
        >
          {(items) => (
            <div className="grid gap-3 md:grid-cols-2">
              {items.map((rx) => (
                <Card key={rx.id} className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mist text-primary">
                        <FileDocIcon size={18} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-bold text-ink">
                          RX-{rx.id.slice(0, 8).toUpperCase()}
                        </p>
                        <p className="mt-0.5 text-xs text-inksoft">
                          Uploaded {formatDateTime(rx.createdAt)}
                        </p>
                      </div>
                    </div>
                    <StatusPill
                      tone={getStatusTone(rx.status)}
                      label={formatStatusLabel(rx.status)}
                    />
                  </div>
                  <RxMessagesPanel prescriptionId={rx.id} />
                </Card>
              ))}
            </div>
          )}
        </Async>
      )}
    </div>
  );
}
