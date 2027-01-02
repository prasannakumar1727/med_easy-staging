# Catalogue, location and customer sign-in

## Medicine catalogue
Source: `junioralive/Indian-Medicine-Dataset` (MIT). After the API is deployed (migration 010), run
once inside the API service:

    pnpm --filter @med-easy/api db:catalogue:import

- Re-running is safe. Only rows with source `imd` are written; demo medicines, listings, prices and
  stock are never changed.
- Every imported medicine is `requiresRx=true` because the file has no prescription flag. There is no
  screen yet for a pharmacist to classify one.
- `referencePricePaise` is the dataset's list price. Selling prices exist only in pharmacy listings.
- The import adds about 140 MB. It refuses to start if the database is already over
  `CATALOGUE_MAX_DB_MB` (default 250).

## Product photos
None ship, and none are assigned automatically. For each photo you are licensed to use, put the file
in `apps/web/public/medicine-images/` and add an entry to `manifest.json` there:

    {"sourceRef":"1","expectedName":"Augmentin 625 Duo Tablet","file":"imd-1.jpg",
     "sourceUrl":"https://...","license":"MANUFACTURER-PERMISSION",
     "attribution":"...","verifiedBy":"..."}

Deploy, then run `pnpm --filter @med-easy/api db:catalogue:images`.

## Google OAuth
In Google Cloud Console: configure the OAuth consent screen (scopes `openid`, `email`, `profile`;
add testers while in Testing), then create an OAuth client ID of type "Web application".

| Setting | Staging value |
| --- | --- |
| Authorised JavaScript origin | `https://med-easy-staging.vercel.app` |
| Authorised redirect URI | `https://med-easy-staging.vercel.app/api/v1/auth/google/callback` |
| Local redirect URI (optional) | `http://localhost:3000/api/v1/auth/google/callback` |

Set on the **API** service: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and confirm
`APPLICATION_URL=https://med-easy-staging.vercel.app` (no path). Never commit the secret.

Google sign-in works only for customer accounts. An existing email/password account is not linked
automatically: sign in with the password, then use "Link Google sign-in" on the account page.

## Location
Coordinates are sent to the API only when the customer presses the button, rounded to about 100 m,
passed to OpenStreetMap Nominatim, and not stored. The public Nominatim server allows one request per
second and no heavy use; choose a paid or self-hosted geocoder before production (`GEOCODER_URL`).
Distances appear only for pharmacies that have `latitude` and `longitude` recorded.

## Still needed before real customers
Approved privacy notice (including location and Google), email address verification, and compliance
approval before `RX_MEDICINE_SALES_ENABLED` is ever changed.
