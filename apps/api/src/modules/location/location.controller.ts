import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../../common/auth';
import { AppError, badRequest } from '../../common/errors';
import { parse } from '../../common/validation';
import { Env } from '../../config/env';
import { Db } from '../../database/db';

const coordinates = z.object({
  latitude: z.number().min(6).max(38),
  longitude: z.number().min(68).max(98),
});

interface Place {
  pincode: string;
  locality: string | null;
  city: string | null;
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(bLat - aLat) / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/**
 * Turns a position the customer chose to share into a PIN code. Coordinates are sent in a POST
 * body (not a URL), rounded to about 100 m, never written to the database and never logged.
 */
@Controller('location')
export class LocationController {
  private cache = new Map<string, Place>();
  private lastLookup = 0;

  constructor(
    private db: Db,
    private env: Env,
  ) {}

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('resolve')
  @HttpCode(200)
  async resolve(@Body() b: unknown) {
    const parsed = coordinates.safeParse(b);
    if (!parsed.success)
      throw badRequest('OUTSIDE_SERVICE_AREA', 'Location lookup covers India only. Enter a PIN code.');
    const lat = Number(parsed.data.latitude.toFixed(3));
    const lng = Number(parsed.data.longitude.toFixed(3));
    const place = await this.reverse(lat, lng);
    return {
      data: {
        ...place,
        pharmacies: await this.nearby(place.pincode, lat, lng),
        attribution: '© OpenStreetMap contributors',
      },
    };
  }

  @Public()
  @Get('pincode/:pincode')
  async byPincode(@Param('pincode') raw: string) {
    const pincode = parse(z.string().regex(/^[1-9]\d{5}$|^000\d{3}$/), raw);
    return { data: { pincode, pharmacies: await this.nearby(pincode) } };
  }

  private async reverse(lat: number, lng: number): Promise<Place> {
    const unavailable = () =>
      new AppError(503, 'LOCATION_UNAVAILABLE', 'We could not look up that location. Enter a PIN code.');
    if (this.env.GEOCODER_URL === 'none') throw unavailable();
    const key = `${lat},${lng}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    // The public geocoder allows one request per second.
    if (Date.now() - this.lastLookup < 1100) throw unavailable();
    this.lastLookup = Date.now();
    let address: Record<string, string> | undefined;
    try {
      const url = new URL(this.env.GEOCODER_URL);
      url.search = new URLSearchParams({
        format: 'jsonv2',
        lat: String(lat),
        lon: String(lng),
        addressdetails: '1',
        zoom: '18',
      }).toString();
      const res = await fetch(url, {
        headers: { 'User-Agent': `MedEasy/0.1 (${this.env.APPLICATION_URL})`, 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw unavailable();
      address = ((await res.json()) as { address?: Record<string, string> }).address;
    } catch {
      throw unavailable();
    }
    const pincode = address?.postcode?.replace(/\s/g, '') ?? '';
    if (!/^[1-9]\d{5}$/.test(pincode)) throw unavailable();
    const place = {
      pincode,
      locality: address?.suburb ?? address?.neighbourhood ?? address?.village ?? null,
      city: address?.city ?? address?.town ?? address?.state_district ?? null,
    };
    if (this.cache.size >= 500) this.cache.clear();
    this.cache.set(key, place);
    return place;
  }

  /** Verified pharmacies that deliver to the PIN, then others in the same sorting district. */
  private async nearby(pincode: string, lat?: number, lng?: number) {
    const rows = await this.db.q<{
      id: string;
      name: string;
      city: string;
      pincode: string;
      latitude: number | null;
      longitude: number | null;
      delivers: boolean;
    }>(
      `SELECT id,name,city,pincode,latitude,longitude,
              ($1 = ANY("servicePincodes")) AS delivers
         FROM pharmacies
        WHERE "verificationStatus"='VERIFIED'
          AND ($1 = ANY("servicePincodes") OR left(pincode,3)=left($1,3))
        ORDER BY delivers DESC, name LIMIT 20`,
      [pincode],
    );
    return rows
      .map(({ latitude, longitude, ...p }) => ({
        ...p,
        distanceKm:
          lat !== undefined && lng !== undefined && latitude !== null && longitude !== null
            ? distanceKm(lat, lng, latitude, longitude)
            : null,
      }))
      .sort(
        (x, y) =>
          Number(y.delivers) - Number(x.delivers) ||
          (x.distanceKm ?? Infinity) - (y.distanceKm ?? Infinity),
      );
  }
}
