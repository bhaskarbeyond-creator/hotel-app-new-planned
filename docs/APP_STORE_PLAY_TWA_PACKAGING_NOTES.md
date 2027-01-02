# `docs/APP_STORE_PLAY_TWA_PACKAGING_NOTES.md` — Optional Post-Pilot Android Play TWA Packaging Notes

> **Status:** Post-Pilot (`P2`) — AtithiOps V4 runs as an installable Android PWA (`VitePWA`) during the Vizag pilot (`VERIFIED = 0/288`).

## 1. Existing PWA Baseline (`vite.config.ts`)
- `manifest.webmanifest`: `display: 'standalone'`, `orientation: 'portrait'`, `theme_color: '#F7F5F0'`, `192/512/maskable` icons.
- `sw.js`: `navigateFallbackDenylist: [/^\/api\//]`, `runtimeCaching: []` — `/api/*` never cached.
- Offline `CLOCK_QR` queue: `INDEXED_DB_OWNER_SCOPED`, `authTokensPersisted: false`, `maxQueueItems: 100`, `maxTokenTtlMinutes: 15`.

## 2. Digital Asset Links (`public/.well-known/assetlinks.json`)
- Serve with `Content-Type: application/json`, HTTP `200`, excluded from SPA fallback rewrites.
- Register the **Google Play App Signing certificate SHA-256** (not upload key).

## 3. Android Permissions & Play Data Safety
- `<uses-permission android:name="android.permission.CAMERA" />` (`required="false"`) for gate QR scanner.
- `tel:112` opens native dialer (`Intent.ACTION_DIAL`) in 1 tap.
- Data Safety: declare **no raw Aadhaar**, **no consumer wallet**, **`₹0` worker fee**, TLS in transit, and DPDP deletion URL.
- Signing keys: Google Play App Signing HSM; upload keystore in org KMS/vault only (never committed to Git).
