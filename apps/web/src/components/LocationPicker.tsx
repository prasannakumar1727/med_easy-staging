'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { savePincode } from '@/lib/location';
import { LocationPinIcon } from '@/components/icons/MedIcons';
import { Button } from '@/components/ui';

export interface AreaResult {
  pincode: string;
  locality?: string | null;
  city?: string | null;
  attribution?: string;
  pharmacies: {
    id: string;
    name: string;
    city: string;
    pincode: string;
    delivers: boolean;
    distanceKm: number | null;
  }[];
}

const GEO_ERRORS: Record<number, string> = {
  1: 'Location permission was not given. Enter your PIN code instead.',
  2: 'Your device could not find its location. Enter your PIN code instead.',
  3: 'Finding your location took too long. Try again or enter your PIN code.',
};

export function LocationPicker({
  onResolved,
  manual = true,
}: {
  onResolved?: (area: AreaResult) => void;
  manual?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [area, setArea] = useState<AreaResult | null>(null);

  const done = (a: AreaResult) => {
    setArea(a);
    savePincode(a.pincode);
    onResolved?.(a);
  };
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : 'Unable to check that area. Try again.');

  // Runs only when the button is pressed: the location is read once and never watched.
  const locate = () => {
    setError('');
    if (!('geolocation' in navigator)) {
      setError(GEO_ERRORS[2]);
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        api<AreaResult>('/location/resolve', {
          method: 'POST',
          body: { latitude: coords.latitude, longitude: coords.longitude },
        })
          .then(done)
          .catch(fail)
          .finally(() => setBusy(false));
      },
      (e) => {
        setBusy(false);
        setError(GEO_ERRORS[e.code] ?? GEO_ERRORS[2]);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(draft)) {
      setError('Enter a 6-digit PIN code.');
      return;
    }
    api<AreaResult>(`/location/pincode/${draft}`).then(done).catch(fail);
  };

  return (
    <div className="space-y-3 text-xs">
      <Button type="button" className="w-full" onClick={locate} disabled={busy}>
        <LocationPinIcon size={14} />
        {busy ? 'Finding your area…' : 'Use my current location'}
      </Button>
      <p className="text-inksoft">
        Your browser asks first. Your position is used once to find the PIN code through
        OpenStreetMap, and the coordinates are not saved.
      </p>
      {manual && (
        <form onSubmit={apply} className="flex gap-2">
          <input
            aria-label="6-digit PIN code"
            inputMode="numeric"
            maxLength={6}
            value={draft}
            onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Or enter PIN code"
            className="min-w-0 flex-1 rounded border border-border px-3 py-2 text-sm tabular-nums"
          />
          <Button type="submit" variant="ghost">
            Check PIN
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="font-semibold text-critical">
          {error}
        </p>
      )}
      {area && (
        <div role="status" className="rounded-md border border-border bg-background p-3">
          <p className="font-bold text-ink">
            {[area.locality, area.city, `PIN ${area.pincode}`].filter(Boolean).join(', ')}
          </p>
          {area.pharmacies.length === 0 ? (
            <p className="mt-1 text-inksoft">
              No verified pharmacy serves this area yet. You can still browse the catalogue.
            </p>
          ) : (
            <ul className="mt-2 space-y-1">
              {area.pharmacies.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span className="text-ink">
                    {p.name}
                    {p.distanceKm !== null && `, ${p.distanceKm} km`}
                  </span>
                  <span className={p.delivers ? 'font-semibold text-success' : 'text-inksoft'}>
                    {p.delivers ? 'Delivers here' : 'Nearby'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {area.attribution && <p className="mt-2 text-[10px] text-inksoft">{area.attribution}</p>}
        </div>
      )}
    </div>
  );
}
