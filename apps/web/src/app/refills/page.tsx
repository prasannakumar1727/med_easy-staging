'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, rupees } from '@/lib/api';
import { useApi, useMe } from '@/lib/hooks';
import { Async, Badge, Button, Card, ErrorBox, Notice, Skeleton } from '@/components/ui';
interface R {
  itemId: string;
  planId: string;
  planStatus: string;
  name: string;
  estimatedRunOut: string;
  nextReminderAt: string | null;
  adjustmentDays: number;
  whatsappOptIn: boolean;
}
interface M {
  id: string;
  name: string;
  isChronicEligible: boolean;
  fromPricePaise: string | null;
}
const ist = (d: string | null) =>
  d
    ? new Date(d).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';
export default function Refills() {
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));
  const s = useApi<R[]>(isCustomer ? '/refills' : null);
  const meds = useApi<{ items: M[] }>(isCustomer ? '/catalogue/search?q=&pageSize=50' : null);
  const [err, setErr] = useState<Error | null>(null);
  const [msg, setMsg] = useState('');
  const router = useRouter();
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      s.reload();
    } catch (e) {
      setErr(e as Error);
    }
  };
  const [f, setF] = useState({
    medicineId: '',
    unitsSupplied: 30,
    unitsPerDay: 1,
    consent: false,
    wa: false,
  });
  return (
    <>
      <h1 className="text-2xl font-semibold">Chronic refills</h1>
      <Notice>
        These dates are estimates from the numbers you enter. They are a convenience reminder, not
        medical advice. Correct them any time. We never order or charge without your confirmation.
      </Notice>
      {err && <ErrorBox error={err} />}
      {msg && (
        <p role="status" className="text-sm">
          {msg}
        </p>
      )}
      {me === undefined ? (
        <Skeleton />
      ) : !isCustomer ? (
        <Card className="space-y-2 py-8 text-center">
          <p className="font-headings font-bold text-ink">Customer account required</p>
          <p className="text-sm text-inksoft">
            Sign in with a customer account to manage chronic refill reminders.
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
      <Async s={s} empty={(d) => d.length === 0}>
        {(d) =>
          d.map((r) => (
            <Card key={r.itemId} className="space-y-2">
              <div className="flex items-center gap-2">
                <p className="font-medium">{r.name}</p>
                <Badge tone={r.planStatus === 'ACTIVE' ? 'green' : 'amber'}>
                  {r.planStatus.toLowerCase()}
                </Badge>
                {r.whatsappOptIn && <Badge>WhatsApp on</Badge>}
              </div>
              <p className="text-sm">
                Estimated run-out: <b>{ist(r.estimatedRunOut)}</b> · Reminder:{' '}
                {ist(r.nextReminderAt)} (about 3 days earlier)
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  onClick={() =>
                    act(() =>
                      api(`/refills/items/${r.itemId}/adjust`, {
                        method: 'PUT',
                        body: { adjustmentDays: r.adjustmentDays - 1 },
                      }),
                    )
                  }
                >
                  Run out 1 day sooner
                </Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    act(() =>
                      api(`/refills/items/${r.itemId}/adjust`, {
                        method: 'PUT',
                        body: { adjustmentDays: r.adjustmentDays + 1 },
                      }),
                    )
                  }
                >
                  1 day later
                </Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    act(() => api(`/refills/items/${r.itemId}/skip`, { method: 'POST' }))
                  }
                >
                  Skip reminder
                </Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    act(async () => {
                      await api(
                        `/refills/plans/${r.planId}/${r.planStatus === 'PAUSED' ? 'resume' : 'pause'}`,
                        { method: 'POST' },
                      );
                    })
                  }
                >
                  {r.planStatus === 'PAUSED' ? 'Resume' : 'Pause'}
                </Button>
                <Button
                  variant="danger"
                  onClick={() =>
                    act(() => api(`/refills/plans/${r.planId}/cancel`, { method: 'POST' }))
                  }
                >
                  Stop
                </Button>
                <Button
                  onClick={async () => {
                    setErr(null);
                    try {
                      const x = await api<{ medicineId: string }>(
                        `/refills/items/${r.itemId}/refill-now`,
                        { method: 'POST' },
                      );
                      setMsg(
                        'Nothing has been ordered. Choose a pharmacy and confirm your order yourself.',
                      );
                      router.push(`/medicine/${x.medicineId}`);
                    } catch (e) {
                      setErr(e instanceof Error ? e : new Error('Unable to open refill item.'));
                    }
                  }}
                >
                  Refill now
                </Button>
              </div>
            </Card>
          ))
        }
      </Async>
      <Card className="space-y-3">
        <h2 className="font-medium">Add a reminder</h2>
        <label className="block text-sm" htmlFor="rm">
          Product
        </label>
        <select
          id="rm"
          value={f.medicineId}
          onChange={(e) => setF({ ...f, medicineId: e.target.value })}
          className="w-full rounded-xl border border-brand-100 p-2"
        >
          <option value="">Select…</option>
          {meds.data?.items
            .filter((m) => m.isChronicEligible)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">
            Units in pack
            <input
              type="number"
              min={1}
              value={f.unitsSupplied}
              onChange={(e) => setF({ ...f, unitsSupplied: Number(e.target.value) })}
              className="mt-1 w-full rounded-xl border border-brand-100 p-2"
            />
          </label>
          <label className="text-sm">
            Units you use per day
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={f.unitsPerDay}
              onChange={(e) => setF({ ...f, unitsPerDay: Number(e.target.value) })}
              className="mt-1 w-full rounded-xl border border-brand-100 p-2"
            />
          </label>
        </div>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={f.consent}
            onChange={(e) => setF({ ...f, consent: e.target.checked })}
          />
          I agree to receive refill reminders.
        </label>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={f.wa}
            onChange={(e) => setF({ ...f, wa: e.target.checked })}
          />
          Also send reminders on WhatsApp (message will not name the product).
        </label>
        <Button
          disabled={!f.consent || !f.medicineId}
          onClick={() =>
            act(() =>
              api('/refills', {
                method: 'POST',
                body: {
                  consentToReminders: true,
                  whatsappOptIn: f.wa,
                  items: [
                    {
                      medicineId: f.medicineId,
                      unitsSupplied: f.unitsSupplied,
                      unitsPerDay: f.unitsPerDay,
                      lastRefillDate: new Date().toISOString(),
                    },
                  ],
                },
              }),
            )
          }
        >
          Create reminder
        </Button>
        <p className="text-xs text-slate-500">
          Price reference:{' '}
          {meds.data?.items.find((m) => m.id === f.medicineId)?.fromPricePaise
            ? rupees(meds.data!.items.find((m) => m.id === f.medicineId)!.fromPricePaise!)
            : '—'}
        </p>
      </Card>
        </>
      )}
    </>
  );
}
