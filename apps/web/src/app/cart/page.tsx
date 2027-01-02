'use client';
import Link from 'next/link';
import { FormEvent, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, CartLine, rupees } from '@/lib/api';
import { notifyCartChanged, useApi, useMe } from '@/lib/hooks';
import {
  BagIcon,
  CashRupeeIcon,
  MinusSquareIcon,
  PlusSquareIcon,
  RxBoxIcon,
  ShieldCheckIcon,
  TrashIcon,
  UpiPhoneIcon,
} from '@/components/icons/MedIcons';
import { ErrorBanner, StatusPill } from '@/components/common/MedUi';
import { Async, Button, Card, Field, Notice, Skeleton } from '@/components/ui';
import { GuestCart } from '@/components/GuestCart';
import { LocationPicker } from '@/components/LocationPicker';
import { useGuestMerge } from '@/lib/guestCart';

type PaymentMethod = 'UPI' | 'COD';

interface Address {
  id: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
}

interface CartData {
  items: CartLine[];
  rxSalesEnabled: boolean;
}

interface Prescription {
  id: string;
  status: string;
  createdAt: string;
}

interface PaymentOptions {
  deliveryFeePaise: string;
  codEnabled?: boolean;
  codMaxPaise?: string;
  upi?: {
    configured: boolean;
    payeeName: string;
    vpaError: string | null;
    provider: string;
  };
}

const EMPTY_ITEMS: CartLine[] = [];

function AddressForm({ onSaved }: { onSaved: () => void }) {
  const [values, setValues] = useState({ line1: '', line2: '', city: '', pincode: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api('/addresses', {
        method: 'POST',
        body: {
          line1: values.line1.trim(),
          line2: values.line2.trim() || undefined,
          city: values.city.trim(),
          pincode: values.pincode.trim(),
        },
      });
      setValues({ line1: '', line2: '', city: '', pincode: '' });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save address.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-background p-4">
      <h3 className="font-headings text-sm font-bold text-ink">Add delivery address</h3>
      <LocationPicker
        manual={false}
        onResolved={(area) =>
          setValues((v) => ({ ...v, pincode: area.pincode, city: area.city ?? v.city }))
        }
      />
      <Field
        label="Street address"
        value={values.line1}
        onChange={(e) => setValues({ ...values, line1: e.target.value })}
        maxLength={200}
        placeholder="House no., street name, area"
        required
      />
      <Field
        label="Landmark / Apartment (optional)"
        value={values.line2}
        onChange={(e) => setValues({ ...values, line2: e.target.value })}
        maxLength={200}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="City"
          value={values.city}
          onChange={(e) => setValues({ ...values, city: e.target.value })}
          maxLength={80}
          required
        />
        <Field
          label="PIN code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          value={values.pincode}
          onChange={(e) => setValues({ ...values, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
          maxLength={6}
          required
        />
      </div>
      <ErrorBanner message={error} />
      <Button type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Save address'}
      </Button>
    </form>
  );
}

export default function CartPage() {
  const router = useRouter();
  const me = useMe();
  const isCustomer = Boolean(me?.roles.includes('CUSTOMER'));

  const merge = useGuestMerge(isCustomer);
  const cart = useApi<CartData>(isCustomer && merge.ready ? '/cart' : null);
  const addresses = useApi<Address[]>(isCustomer ? '/addresses' : null);
  const paymentOpts = useApi<PaymentOptions>(isCustomer ? '/orders/delivery-fee' : null);
  const prescriptions = useApi<Prescription[]>(isCustomer ? '/prescriptions/mine' : null);

  const [addressId, setAddressId] = useState('');
  const [prescriptionId, setPrescriptionId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyListing, setBusyListing] = useState('');
  const idempotencyKey = useRef(crypto.randomUUID());

  const lines = cart.data?.items ?? EMPTY_ITEMS;
  const chosenAddress = addressId || addresses.data?.[0]?.id || '';
  const rxRequired = lines.some((line) => line.requiresRx);
  const subtotal = useMemo(
    () => lines.reduce((sum, line) => sum + BigInt(line.pricePaise) * BigInt(line.quantity), 0n),
    [lines],
  );
  const total = paymentOpts.data && subtotal + BigInt(paymentOpts.data.deliveryFeePaise);
  const codEnabled = paymentOpts.data?.codEnabled ?? true;
  const codMaxPaise = BigInt(paymentOpts.data?.codMaxPaise ?? '500000');
  const codEligible = codEnabled && (!total || total <= codMaxPaise);
  const effectiveMethod: PaymentMethod = paymentMethod === 'COD' && codEligible ? 'COD' : 'UPI';
  const upiInfo = paymentOpts.data?.upi;

  const unavailable = lines.filter((line) => !line.availableForSale);
  const selectedPrescription = prescriptions.data?.find((item) => item.id === prescriptionId);
  const prescriptionInvalid =
    rxRequired &&
    (!cart.data?.rxSalesEnabled ||
      !selectedPrescription ||
      selectedPrescription.status === 'REJECTED');

  const updateQuantity = async (line: CartLine, quantity: number) => {
    setError('');
    setBusyListing(line.listingId);
    try {
      await api('/cart/items', {
        method: 'PUT',
        body: { listingId: line.listingId, quantity },
      });
      notifyCartChanged();
      cart.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update cart quantity.');
    } finally {
      setBusyListing('');
    }
  };

  const removeLine = async (line: CartLine) => {
    setError('');
    setBusyListing(line.listingId);
    try {
      await api(`/cart/items/${line.listingId}`, { method: 'DELETE' });
      notifyCartChanged();
      cart.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to remove this item.');
    } finally {
      setBusyListing('');
    }
  };

  const placeOrder = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const order = await api<{ orderId: string }>('/orders/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey.current },
        body: {
          items: lines.map((line) => ({
            listingId: line.listingId,
            quantity: line.quantity,
          })),
          addressId: chosenAddress,
          prescriptionId: prescriptionId || undefined,
          paymentMethod: effectiveMethod,
        },
      });
      try {
        await api('/cart', { method: 'DELETE' });
        notifyCartChanged();
      } catch (cleanupError) {
        setNotice(
          `Order created, but cart could not be cleared. ${
            cleanupError instanceof Error ? cleanupError.message : ''
          }`,
        );
      }
      router.push(`/orders/${order.orderId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to place order.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-headings text-2xl font-bold text-ink">Cart &amp; Checkout</h1>
        <p className="mt-1 text-sm text-inksoft">
          Review your selected pharmacy items, delivery address, and payment method before ordering.
        </p>
      </div>

      {me === undefined || (isCustomer && !merge.ready) ? (
        <Skeleton />
      ) : me === null ? (
        <GuestCart />
      ) : !isCustomer ? (
        <Card className="space-y-3 py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-mist text-primary">
            <BagIcon size={22} />
          </div>
          <h2 className="font-headings text-lg font-bold text-ink">Customer account required</h2>
          <p className="mx-auto max-w-md text-sm text-inksoft">
            Sign in with a customer account to view your private saved cart and complete checkout.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link
              href="/login"
              className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-pine"
            >
              Sign in
            </Link>
            <Link
              href="/demo-accounts"
              className="rounded-xl border border-border bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-mist"
            >
              Demo Accounts
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <ErrorBanner message={error} />
          {(merge.skipped > 0 || merge.failed) && (
            <Notice>
              Some items chosen before you signed in could not be added: they may be from another
              pharmacy than your saved cart, or out of stock.
            </Notice>
          )}
          {notice && <Notice>{notice}</Notice>}

          <Async
            s={cart}
            empty={(data) => data.items.length === 0}
            emptyTitle="Your cart is empty"
            emptyHint={
              <>
                Browse verified medicines and compare pharmacy prices.{' '}
                <Link href="/" className="font-semibold text-primary underline underline-offset-2">
                  Browse medicines
                </Link>
              </>
            }
          >
            {(data) => (
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.85fr)]">
                <div className="space-y-4">
                  {/* Single Pharmacy Card */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-white p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-mist text-primary">
                        <ShieldCheckIcon size={18} />
                      </div>
                      <div>
                        <p className="font-headings text-sm font-bold text-ink">
                          {data.items[0]?.pharmacy}
                        </p>
                        <p className="text-xs text-inksoft">
                          All cart items are fulfilled by one licensed pharmacy
                        </p>
                      </div>
                    </div>
                    <StatusPill tone="success" label="Verified" />
                  </div>

                  {/* Line Items */}
                  <Card>
                    <h2 className="mb-3 font-headings text-base font-bold text-ink">
                      Selected Medicines ({data.items.length})
                    </h2>
                    <ul className="divide-y divide-border">
                      {data.items.map((line) => (
                        <li
                          key={line.listingId}
                          className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-ink">{line.name}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              {line.requiresRx && <StatusPill tone="rx" label="Rx required" showDot={false} />}
                              <span className="text-xs tabular-nums text-inksoft">
                                {rupees(line.pricePaise)} each
                              </span>
                              {!line.availableForSale && (
                                <StatusPill
                                  tone="critical"
                                  label={
                                    line.available < line.quantity
                                      ? 'Insufficient stock'
                                      : 'Unavailable'
                                  }
                                />
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="flex items-center overflow-hidden rounded-lg border border-primary bg-white">
                              <button
                                type="button"
                                aria-label={`Decrease ${line.name} quantity`}
                                disabled={line.quantity <= 1 || busyListing === line.listingId}
                                onClick={() => void updateQuantity(line, line.quantity - 1)}
                                className="flex h-8 w-8 items-center justify-center text-primary hover:bg-mist disabled:opacity-40"
                              >
                                <MinusSquareIcon size={12} />
                              </button>
                              <span className="min-w-[26px] text-center text-xs font-bold tabular-nums text-ink">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase ${line.name} quantity`}
                                disabled={
                                  line.quantity >= 20 ||
                                  line.quantity >= line.available ||
                                  busyListing === line.listingId
                                }
                                onClick={() => void updateQuantity(line, line.quantity + 1)}
                                className="flex h-8 w-8 items-center justify-center bg-primary text-white hover:bg-pine disabled:opacity-40"
                              >
                                <PlusSquareIcon size={12} />
                              </button>
                            </div>

                            <div className="w-24 text-right font-bold tabular-nums text-ink">
                              {rupees(BigInt(line.pricePaise) * BigInt(line.quantity))}
                            </div>

                            <button
                              type="button"
                              aria-label={`Remove ${line.name}`}
                              disabled={busyListing === line.listingId}
                              onClick={() => void removeLine(line)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-inksoft hover:border-critical hover:bg-criticalbg hover:text-critical"
                            >
                              <TrashIcon size={14} />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>

                  {/* Payment Method Selection (matching Medeasy_frontend Checkout Step 3) */}
                  <Card className="space-y-3">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-inksoft">
                        Payment Method
                      </span>
                      <h2 className="font-headings text-base font-bold text-ink">
                        Choose how to pay
                      </h2>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {/* UPI Card */}
                      <label
                        className={`flex cursor-pointer flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                          effectiveMethod === 'UPI'
                            ? 'border-primary bg-mist/70 ring-1 ring-primary'
                            : 'border-border bg-white hover:border-primary/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5">
                            <input
                              type="radio"
                              name="paymentMethod"
                              value="UPI"
                              checked={effectiveMethod === 'UPI'}
                              onChange={() => setPaymentMethod('UPI')}
                              className="mt-1 text-primary focus:ring-primary"
                            />
                            <div>
                              <div className="flex items-center gap-1.5 text-sm font-bold text-ink">
                                <UpiPhoneIcon size={16} className="text-primary" />
                                <span>UPI</span>
                              </div>
                              <p className="mt-0.5 text-xs text-inksoft">
                                Pay using GPay, PhonePe, Paytm or any UPI app
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-sm bg-successbg px-2 py-0.5 text-[10px] font-bold text-success">
                            FAST
                          </span>
                        </div>

                        <div className="rounded-xl border border-border bg-white px-3 py-2 text-[11px]">
                          {upiInfo?.configured ? (
                            <p className="text-inksoft">
                              A secure QR code with the exact order amount will be generated on the
                              next screen. Upload a payment screenshot after paying for pharmacist
                              verification.
                            </p>
                          ) : (
                            <p className="font-medium text-warning">
                              {upiInfo?.vpaError ||
                                'UPI QR generation is not configured on the server yet.'}
                            </p>
                          )}
                          {total !== undefined && (
                            <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                              <span className="text-inksoft">Exact payable</span>
                              <span className="font-bold tabular-nums text-ink">{rupees(total)}</span>
                            </div>
                          )}
                        </div>
                      </label>

                      {/* Cash on Delivery Card */}
                      <label
                        className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                          !codEligible
                            ? 'cursor-not-allowed border-border bg-muted/40 opacity-65'
                            : effectiveMethod === 'COD'
                              ? 'cursor-pointer border-primary bg-mist/70 ring-1 ring-primary'
                              : 'cursor-pointer border-border bg-white hover:border-primary/50'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="radio"
                            name="paymentMethod"
                            value="COD"
                            disabled={!codEligible}
                            checked={effectiveMethod === 'COD'}
                            onChange={() => setPaymentMethod('COD')}
                            className="mt-1 text-primary focus:ring-primary"
                          />
                          <div>
                            <div className="flex items-center gap-1.5 text-sm font-bold text-ink">
                              <CashRupeeIcon size={16} className="text-primary" />
                              <span>Cash on Delivery</span>
                            </div>
                            <p className="mt-0.5 text-xs text-inksoft">
                              Pay cash to the delivery partner at handover
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-border bg-white px-3 py-2 text-[11px] text-inksoft">
                          {!codEnabled ? (
                            <span className="font-semibold text-critical">
                              COD is currently disabled.
                            </span>
                          ) : total !== undefined && total > codMaxPaise ? (
                            <span className="font-semibold text-critical">
                              Not available above {rupees(codMaxPaise)}. Choose UPI.
                            </span>
                          ) : (
                            <span>
                              No extra COD fee · Available up to{' '}
                              <strong className="text-ink">{rupees(codMaxPaise)}</strong> · Remains
                              unpaid until collection.
                            </span>
                          )}
                        </div>
                      </label>
                    </div>
                  </Card>

                  {/* Prescription Card when Rx required */}
                  {rxRequired && (
                    <div className="overflow-hidden rounded-xl border border-border bg-white">
                      <div className="flex items-center gap-2.5 bg-pine px-5 py-3 text-white">
                        <RxBoxIcon size={18} className="shrink-0" />
                        <div className="text-xs">
                          <span className="font-bold">Prescription required. </span>
                          <span className="opacity-85">
                            Pharmacist review is mandatory before dispatch.
                          </span>
                        </div>
                      </div>
                      <div className="space-y-3 p-5">
                        {!data.rxSalesEnabled ? (
                          <Notice>
                            Prescription medicine sales are currently disabled by backend
                            configuration. This cart cannot be checked out as an Rx order.
                          </Notice>
                        ) : (
                          <Async
                            s={prescriptions}
                            empty={(items) => items.length === 0}
                            emptyTitle="No prescriptions uploaded yet"
                          >
                            {(items) => (
                              <label className="block space-y-1 text-xs font-semibold text-ink">
                                Select an uploaded prescription
                                <select
                                  value={prescriptionId}
                                  onChange={(e) => setPrescriptionId(e.target.value)}
                                  className="min-h-11 w-full rounded-xl border border-border bg-white px-3 text-sm"
                                >
                                  <option value="">Choose prescription</option>
                                  {items.map((item) => (
                                    <option
                                      key={item.id}
                                      value={item.id}
                                      disabled={item.status === 'REJECTED'}
                                    >
                                      {item.id.slice(0, 8).toUpperCase()} ·{' '}
                                      {item.status.replaceAll('_', ' ').toLowerCase()} ·{' '}
                                      {new Date(item.createdAt).toLocaleDateString('en-IN', {
                                        timeZone: 'Asia/Kolkata',
                                      })}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </Async>
                        )}
                        <Link
                          href="/prescriptions/upload"
                          className="inline-flex rounded-xl border border-primary px-4 py-2 text-xs font-semibold text-primary hover:bg-mist"
                        >
                          Upload new prescription
                        </Link>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Sticky Checkout Column */}
                <div className="space-y-4 lg:sticky lg:top-20">
                  <Card className="space-y-3">
                    <h2 className="font-headings text-base font-bold text-ink">Deliver to</h2>
                    <Async
                      s={addresses}
                      empty={(items) => items.length === 0}
                      emptyTitle="No saved address"
                    >
                      {(items) => (
                        <label className="block space-y-1.5 text-xs font-semibold text-ink">
                          Delivery address
                          <select
                            value={chosenAddress}
                            onChange={(e) => setAddressId(e.target.value)}
                            className="min-h-11 w-full rounded-xl border border-border bg-white px-3 text-sm font-normal"
                          >
                            {items.map((address) => (
                              <option key={address.id} value={address.id}>
                                {address.line1}
                                {address.line2 ? `, ${address.line2}` : ''}, {address.city},{' '}
                                {address.state} {address.pincode}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </Async>

                    {addresses.data?.length === 0 && <AddressForm onSaved={addresses.reload} />}
                    {addresses.data && addresses.data.length > 0 && (
                      <details>
                        <summary className="cursor-pointer text-xs font-semibold text-primary hover:underline">
                          + Add another address
                        </summary>
                        <div className="mt-3">
                          <AddressForm onSaved={addresses.reload} />
                        </div>
                      </details>
                    )}
                  </Card>

                  <Card className="space-y-4">
                    <h2 className="font-headings text-base font-bold text-ink">Bill Summary</h2>
                    <dl className="space-y-2.5 text-sm">
                      <div className="flex justify-between gap-3">
                        <dt className="text-inksoft">Item subtotal</dt>
                        <dd className="font-semibold tabular-nums text-ink">{rupees(subtotal)}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-inksoft">Delivery fee</dt>
                        <dd className="font-semibold tabular-nums text-ink">
                          {paymentOpts.data
                            ? rupees(paymentOpts.data.deliveryFeePaise)
                            : 'Loading…'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-inksoft">Payment method</dt>
                        <dd className="font-semibold text-ink">
                          {effectiveMethod === 'COD' ? 'Cash on Delivery' : 'UPI'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3 border-t border-border pt-3 text-base font-bold">
                        <dt className="text-ink">
                          {effectiveMethod === 'COD' ? 'Payable on delivery' : 'Order total'}
                        </dt>
                        <dd className="tabular-nums text-primary">
                          {total === undefined ? '—' : rupees(total)}
                        </dd>
                      </div>
                    </dl>
                    {paymentOpts.error && <ErrorBanner message={paymentOpts.error.message} />}
                    <Notice>
                      {effectiveMethod === 'COD'
                        ? 'Prices and stock are revalidated server-side. Order remains unpaid until cash is collected at delivery.'
                        : 'Prices and stock are revalidated server-side. Payment is verified on the next screen via signed server confirmation.'}
                    </Notice>
                    {unavailable.length > 0 && (
                      <p role="alert" className="text-xs font-semibold text-critical">
                        Remove or reduce unavailable items before placing the order.
                      </p>
                    )}
                    <Button
                      className="w-full py-3"
                      disabled={
                        busy ||
                        !chosenAddress ||
                        !total ||
                        unavailable.length > 0 ||
                        prescriptionInvalid
                      }
                      onClick={() => void placeOrder()}
                    >
                      {busy
                        ? 'Confirming order…'
                        : effectiveMethod === 'COD'
                          ? `Place COD Order · ${total ? rupees(total) : '—'}`
                          : `Continue to UPI · ${total ? rupees(total) : '—'}`}
                    </Button>
                  </Card>
                </div>
              </div>
            )}
          </Async>
        </>
      )}
    </div>
  );
}
