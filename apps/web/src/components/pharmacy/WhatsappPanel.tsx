'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import {
  Async,
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  SectionHeading,
  StatusBadge,
} from '@/components/ui';

interface PharmacyWhatsApp {
  id: string;
  name: string;
  whatsappEnabled: boolean;
  ownerPhone: string | null;
}
interface WhatsAppStatus {
  provider: string;
  configured: boolean;
  simulated: boolean;
  note: string;
  pharmacies: PharmacyWhatsApp[];
}
interface Order {
  id: string;
  fulfilmentId?: string;
  fulfilmentStatus?: string;
  status: string;
  paymentStatus: string;
  totalPaise: string;
  rxRequired: boolean;
  createdAt: string;
}

export function WhatsappPanel({
  enabled,
  onOpenOrders,
}: {
  enabled: boolean;
  onOpenOrders?: () => void;
}) {
  const status = useApi<WhatsAppStatus>(enabled ? '/pharmacy/whatsapp' : null);
  const orders = useApi<Order[]>(enabled ? '/pharmacy/orders' : null);
  const [selectedId, setSelectedId] = useState('');
  const [phone, setPhone] = useState('');
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState('');

  const selected =
    status.data?.pharmacies.find((pharmacy) => pharmacy.id === selectedId) ??
    status.data?.pharmacies[0];

  useEffect(() => {
    const first = status.data?.pharmacies[0];
    if (!selectedId && first) {
      setSelectedId(first.id);
      setPhone(first.ownerPhone ?? '');
      setAlertsEnabled(first.whatsappEnabled);
    }
  }, [selectedId, status.data]);

  if (!enabled) return null;

  const incoming = (orders.data ?? []).filter(
    (order) => (order.fulfilmentStatus || order.status) === 'AWAITING_PHARMACY',
  );
  const connectionText = !status.data?.configured
    ? 'Not configured'
    : status.data.simulated
      ? 'Development simulation'
      : 'Provider configured';
  const connectionTone = !status.data?.configured
    ? 'slate'
    : status.data.simulated
      ? 'amber'
      : 'green';

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setError(null);
    setNotice('');
    setSaving(true);
    try {
      await api('/pharmacy/whatsapp/settings', {
        method: 'PUT',
        body: { pharmacyId: selected.id, enabled: alertsEnabled, ownerPhone: phone || null },
      });
      setNotice('WhatsApp notification preferences saved.');
      status.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Unable to save notification settings.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headings text-lg font-bold text-ink">WhatsApp order acceptance</h2>
          <p className="text-xs text-inksoft">
            Configure privacy-safe order alerts and review every order in the authenticated Med Easy
            dashboard.
          </p>
        </div>
        <Badge tone={connectionTone}>{connectionText}</Badge>
      </div>
      {error && <ErrorBox error={error} />}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
          {notice}
        </p>
      )}

      <Card>
        <SectionHeading
          title="Verified order review flow"
          detail="WhatsApp is only a notification channel; it cannot approve or reject an order."
        />
        <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {[
            ['Order placed', 'Customer completes checkout'],
            ['Alert attempted', 'Provider status is shown below'],
            ['Secure link opened', 'Single-use review link expires'],
            ['Sign in required', 'Med Easy checks pharmacy membership'],
            ['Confirm decision', 'Accept or reject on Med Easy'],
            ['Status recorded', 'Backend audits the action'],
          ].map(([title, detail], index) => (
            <li key={title} className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs font-semibold text-brand-700">
                {index + 1}. {title}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-600">{detail}</p>
            </li>
          ))}
        </ol>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <SectionHeading
            title="WhatsApp business settings"
            detail="Settings are pharmacy-scoped and available to authorized pharmacy owners."
          />
          <Async s={status} empty={(data) => data.pharmacies.length === 0}>
            {(data) => {
              const pharmacy =
                data.pharmacies.find((item) => item.id === selectedId) ?? data.pharmacies[0];
              if (!pharmacy)
                return <p className="text-sm text-slate-600">No pharmacy membership found.</p>;
              return (
                <form className="space-y-4" onSubmit={(event) => void saveSettings(event)}>
                  <label className="block space-y-1 text-sm font-medium">
                    Pharmacy
                    <select
                      value={pharmacy.id}
                      onChange={(event) => {
                        const next = data.pharmacies.find((item) => item.id === event.target.value);
                        setSelectedId(event.target.value);
                        setPhone(next?.ownerPhone ?? '');
                        setAlertsEnabled(next?.whatsappEnabled ?? false);
                      }}
                      className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                    >
                      {data.pharmacies.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Field
                    label="Business WhatsApp phone (E.164)"
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+919876543210"
                    pattern="^\+[1-9][0-9]{7,14}$"
                    autoComplete="tel"
                  />
                  <label className="flex items-start gap-3 rounded-lg border border-slate-100 p-3 text-sm">
                    <input
                      type="checkbox"
                      checked={alertsEnabled}
                      onChange={(event) => setAlertsEnabled(event.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-brand-600"
                    />
                    <span>
                      <span className="block font-medium text-slate-800">
                        Enable new-order notification attempts
                      </span>
                      <span className="mt-1 block text-xs text-slate-500">
                        Requires an approved provider configuration. Saving this setting does not
                        send a test message.
                      </span>
                    </span>
                  </label>
                  <Button type="submit" disabled={saving}>
                    {saving ? 'Saving…' : 'Save settings'}
                  </Button>
                </form>
              );
            }}
          </Async>
        </Card>

        <Card>
          <SectionHeading
            title="Connection & privacy"
            detail="Provider state returned by the backend."
          />
          <Async s={status}>
            {(data) => (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 p-3">
                  <div>
                    <p className="text-sm font-medium">Provider status</p>
                    <p className="mt-1 text-xs text-slate-500">{data.note}</p>
                  </div>
                  <Badge tone={data.configured ? (data.simulated ? 'amber' : 'green') : 'slate'}>
                    {data.configured
                      ? data.simulated
                        ? 'Simulated'
                        : 'Configured'
                      : 'Not configured'}
                  </Badge>
                </div>
                {selected && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 p-3">
                    <div>
                      <p className="text-sm font-medium">{selected.name}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {selected.ownerPhone
                          ? `Business number ending ${selected.ownerPhone.slice(-4)}`
                          : 'No business number saved'}
                      </p>
                    </div>
                    <Badge tone={selected.whatsappEnabled ? 'green' : 'slate'}>
                      {selected.whatsappEnabled ? 'Alerts enabled' : 'Alerts off'}
                    </Badge>
                  </div>
                )}
                <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-800">
                    Privacy-safe template preview
                  </p>
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-xs text-slate-500">Med Easy Orders · Preview only</p>
                    <p className="mt-2 text-sm text-slate-800">
                      Med Easy: a new order is ready for review. Sign in to your secure Med Easy
                      dashboard to continue.
                    </p>
                  </div>
                  <p className="mt-2 text-xs leading-5 text-slate-600">
                    No patient name, medicine, address or prescription data is included. This
                    preview is not a sent message.
                  </p>
                </div>
              </div>
            )}
          </Async>
        </Card>
      </div>

      <Card>
        <SectionHeading
          title="Incoming orders awaiting acceptance"
          detail="Actual pharmacy orders; use the Orders tab to review and decide."
          action={
            onOpenOrders ? (
              <button
                type="button"
                onClick={onOpenOrders}
                className="text-xs font-medium text-brand-700 underline"
              >
                Open order queue
              </button>
            ) : undefined
          }
        />
        <Async
          s={orders}
          empty={(data) =>
            data.filter((order) => (order.fulfilmentStatus || order.status) === 'AWAITING_PHARMACY')
              .length === 0
          }
        >
          {() => (
            <ul className="space-y-2">
              {incoming.map((order) => (
                <li
                  key={order.fulfilmentId || order.id}
                  className="flex flex-col gap-2 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-slate-500">
                      Order {order.id.slice(0, 8).toUpperCase()}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Alert content is intentionally not displayed here.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    <StatusBadge status={order.fulfilmentStatus || order.status} />
                    <span className="text-xs text-slate-500">
                      {new Date(order.createdAt).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Card>
    </div>
  );
}
