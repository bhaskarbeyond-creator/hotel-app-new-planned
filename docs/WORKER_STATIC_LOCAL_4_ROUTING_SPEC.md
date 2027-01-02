# WORKER STATIC_LOCAL 4 — Routing Spec (read-only, NOT applied)

**Scope:** the 4 `WORKER` destinations with `deliveryStatus === 'STATIC_LOCAL'` that the
`cc3c199` audit found are **panel-backed but not routed**. **This document is a spec only — no
`src/` edit, no manifest edit, no mount applied.** It proposes exact wiring and the assertions that
must pass before it lands.

Base for every line reference: `origin/audit/v4-isolated-slices` = `07c4b77725b3de66cb3bacd050b54b33f248ea05`.

## 1. The 4 destinations, as they stand

| id | module / order | host panel | section | manifest row (current) | in a mount map? | `legacyTabId` | current API calls the panel makes (path + panel line; HTTP method per the panel fetch options) |
|---|---|---|---|---|---|---|---|
| `worker.shift.reporting` | `worker-shift` / 2 | `src/components/V4WorkerShiftOpsPanel.tsx` | `reporting` (panel default) | `src/navigation/manifest.ts:745` `planned('WORKER','worker-shift',2,'worker.shift.reporting','Reporting Guide','Gate location, timing, and uniform checklist.')` | **no** | **absent** (`planned()` never sets it) | `/api/v1/final-ops/worker/shift-ops?limit=25` (:407) · `/api/v1/final-ops/worker/shift-ops` (:461)|
| `worker.scan.tips` | `worker-scan` / 6 | `src/components/V4WorkerScanOpsPanel.tsx` | `tips` | `src/navigation/manifest.ts` (`planned(...)`, `worker-scan` module) | **no** | **absent** | `/api/v1/final-ops/worker/shift-ops?limit=25` (:221) · `/api/v1/final-ops/worker/shift-ops` (:255) · `/api/v1/final-ops/worker/support-tickets` (:291)|
| `worker.safety.guidelines` | `worker-safety` / 3 | `src/components/V4WorkerSafetyGuidePanel.tsx` | `guidelines` | `src/navigation/manifest.ts` (`planned(...)`, `worker-safety` module) | **no** | **absent** | `/api/v1/final-ops/worker/support-tickets` (:216) · `/api/v1/final-ops/worker/qualifications` (:250) · `/api/v1/final-ops/worker/availability` (:283)|
| `worker.safety.respect` | `worker-safety` / 4 | `src/components/V4WorkerSafetyGuidePanel.tsx` | `respect` | `src/navigation/manifest.ts` (`planned(...)`, `worker-safety` module) | **no** | **absent** | `/api/v1/final-ops/worker/support-tickets` (:216) · `/api/v1/final-ops/worker/qualifications` (:250) · `/api/v1/final-ops/worker/availability` (:283)|

All four sections **already exist** in their panels — no panel work is required:
`WorkerShiftOpsSection` includes `'reporting'` (`V4WorkerShiftOpsPanel.tsx:25,49-54`, default at
:360), `WorkerScanOpsSection` includes `'tips'` (`V4WorkerScanOpsPanel.tsx:28,46-51`), and
`WorkerSafetyGuideSection` is `'emergency'|'guidelines'|'respect'|'check-in'|'training'`
(`V4WorkerSafetyGuidePanel.tsx:22-27,36-41`). All three panels take the identical props
`{ authToken?, authUser?, initialSection? }`, and `V4WorkerSafetyGuidePanel` is currently **not
mounted anywhere in `src/views/`** — its two entries would be its first mount.

## 2. Why they do not render today (two independent blockers)

1. **No mount entry.** The shell derives rail items only from the mount/role maps —
   `BATCH1_MOUNTS`…`BATCH11_MOUNTS` (`src/views/ProductShellView.tsx:290-470`),
   `BATCH12_WAVE_C_ROLE` (:489) and `BATCH13_WORKER_RIGHTS_ROLE` (:480). The four ids appear in
   **none** of them (0 references in `src/views/ProductShellView.tsx`).
2. **No `legacyTabId`.** Every rail derivation and mount resolution is gated on
   `dest.legacyTabId === dest.id && <MAP>.get(dest.id)?.role === user.role` (:2634, 2643, 2652 …,
   and the mount lookups :2773-2813). `legacyTabId` is optional
   (`src/navigation/types.ts:23`) and is set **only** by `createWiredDestination`
   (`src/navigation/manifest.ts:125,146`); the `planned()` factory (:161-179) omits it. So even
   adding a mount entry would not surface the destination while the manifest row stays `planned()`.

Note: the parallel binding in `src/navigation/v4FinalBatch3.ts` (`batch3Wired(...)`, :30-54) sets
`legacyTabId` to the **panel key** (`'v4-worker-shift-ops'`), which does **not** satisfy the
`legacyTabId === dest.id` gate — the routed neighbours (`worker.shift.captain`, `:746`) use
`legacyTabId === id`. The spec below follows the neighbour convention.

## 3. Proposed wiring (spec only — do not apply from this document)

### Step 1 — `src/navigation/manifest.ts`: swap `planned(...)` → `wired(..., legacyTabId = id)`

Neighbouring row for comparison (`manifest.ts:746`):
`wired('WORKER','worker-shift',3,'worker.shift.captain','Team Lead Contact','Masked shift captain escalation instructions.','worker.shift.captain')`.

```ts
// manifest.ts:745  (before)
planned('WORKER', 'worker-shift', 2, 'worker.shift.reporting', 'Reporting Guide', 'Gate location, timing, and uniform checklist.'),
// (after)
wired('WORKER', 'worker-shift', 2, 'worker.shift.reporting', 'Reporting Guide', 'Gate location, timing, and uniform checklist.', 'worker.shift.reporting'),

// worker-scan module
wired('WORKER', 'worker-scan', 6, 'worker.scan.tips', 'Scanner Guide', 'Quick tips for low-light banquet service gates.', 'worker.scan.tips'),

// worker-safety module (x2)
wired('WORKER', 'worker-safety', 3, 'worker.safety.guidelines', 'Venue Safety Rules', 'Kitchen, banquet floor, and late-night transport tips.', 'worker.safety.guidelines'),
wired('WORKER', 'worker-safety', 4, 'worker.safety.respect', 'Dignity Charter', 'Zero-tolerance harassment policy and reporting path.', 'worker.safety.respect'),
```

Effect: `capabilityStatus` `PLANNED_BACKEND`→`API_READY`, `deliveryStatus`
`STATIC_LOCAL`→`WIRED`, `legacyTabId` set, `showInCommandPalette` `false`→`true`.

### Step 2 — `src/views/ProductShellView.tsx`: add a `BATCH14_MOUNTS` cohort

Mirror the `BATCH11` shape exactly (map at :470, rail derivation :2724-2732, mount resolution
:2811-2813, `railItems` composition :2751):

```tsx
// after the BATCH11_MOUNTS block (:470)
const BATCH14_MOUNTS = new Map<string, { role: UserRole; render: (props: Batch1MountProps) => React.ReactNode }>([
  ['worker.shift.reporting', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerShiftOpsPanel authToken={token} authUser={user} initialSection="reporting" /> }],
  ['worker.scan.tips', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerScanOpsPanel authToken={token} authUser={user} initialSection="tips" /> }],
  ['worker.safety.guidelines', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerSafetyGuidePanel authToken={token} authUser={user} initialSection="guidelines" /> }],
  ['worker.safety.respect', { role: 'WORKER', render: ({ user, token }) => <LazyV4WorkerSafetyGuidePanel authToken={token} authUser={user} initialSection="respect" /> }],
]);

// rail derivation (after batch13RailItems, :2742)
const batch14RailItems: AppShellRailItem[] = standalone && user
  ? getVisibleRailModules(user.role).flatMap((mod) =>
      mod.destinations.flatMap((dest) =>
        dest.legacyTabId === dest.id && BATCH14_MOUNTS.get(dest.id)?.role === user.role
          ? [{ id: dest.id, label: dest.label, group: mod.group, icon: <ClipboardList className="w-4 h-4" /> }]
          : []
      )
    )
  : [];

// mount resolution (after batch11Mount, :2813)
const batch14Mount = standalone && user && batch14RailItems.some((item) => item.id === effectiveNavId)
  ? BATCH14_MOUNTS.get(effectiveNavId)
  : undefined;

// railItems composition (:2751) — append …batch14RailItems
```

Also required: a `LazyV4WorkerSafetyGuidePanel` lazy import beside the existing ones (:257-264),
and the panel render wired where the other `batchNMount` objects are rendered.

## 4. Acceptance assertions (all must pass before merge)

| # | Assertion | How it is checked |
|---|---|---|
| A1 | Each of the 4 ids has `deliveryStatus === 'WIRED'`, `capabilityStatus === 'API_READY'`, `legacyTabId === id` | `src/navigation/manifest.test.ts` (extend) / `node scripts/check-all-slices-reconciliation.mjs --strict` |
| A2 | `STATIC_LOCAL` census drops **24 → 20** and `WORKER` `STATIC_LOCAL` drops **4 → 0**; `NOT_AVAILABLE` stays 43 | reconciliation report + `docs/STATIC_LOCAL_24_AUDIT.md` / `docs/NOT_AVAILABLE_43_TRIAGE.md` must be re-stamped in the same PR |
| A3 | Each id appears in **exactly one** mount map; ids unique; every mount line matches the single-line house shape | `server/v4Batch1MountContract.test.ts` (house template: parses the map block out of `ProductShellView.tsx`) |
| A4 | Pinned mount counts bump by the new cohort and the promoted-row total rises **130 → 134** (`promotedIds`, `legacyTabId === id`) | `server/v4Batch1MountContract.test.ts:206-223` (+ a new `BATCH14` count assert) |
| A5 | Rail + command palette leak guard: no `PLANNED_BACKEND`/`DEFERRED` entry leaks into `getVisibleRailModules` / `getCommandPaletteDestinations`; mobile docks map only to live wired destinations | `src/navigation/manifest.test.ts` `[V4-08C.1-03]`, `[V4-08C.1-04]`, `[V4-08C.3a-01]` |
| A6 | Verification status stays honest: `wired()` defaults to `UNVERIFIED` without SHA-bound evidence; `VERIFIED` remains **0/288** | `src/navigation/manifest.test.ts` `[V4-08S.4-01]`, `node scripts/check-verification-evidence.mjs` |
| A7 | Promotion is evidence-gated, not self-asserted: no `promotedToWired` without live PG16 + Playwright evidence | `node scripts/check-not-available-promotion-ready.mjs` (`promotedToWired: false` — "strictly forbidden without live PG16/Playwright CI evidence") |
| A8 | Live: each id renders its section in Chromium (panel heading + section visible), and the 3 `/api/v1/final-ops/worker/*` endpoints answer 200 for a WORKER session | new Playwright spec on the `data-nav-id` contract (pattern: `e2e/v4Batch1WiredMount.spec.ts`) + the `postgres16` job |
| A9 | Non-regression: `node scripts/check-all-slices-reconciliation.mjs --strict`, `node scripts/check-ui-rollout-gates.mjs`, `node scripts/check-secrets.mjs`, `npx tsc --noEmit`, `npm run build` all PASS; `npx tsx --test server/v4Batch1MountContract.test.ts src/navigation/manifest.test.ts` PASS | CI |

## 5. Notes and risks

- **No backend code is needed.** The panels already call live endpoints; the gap is purely
  manifest + shell wiring.
- **Census drift is the main side effect.** Flipping 4 rows changes published counts
  (`STATIC_LOCAL` 24→20) — the two forensic docs that quote them must be re-stamped in the same
  PR, or they will contradict the manifest.
- **Promotion still needs proof.** Step 1 makes the rows `WIRED`; `VERIFIED` stays 0 until
  SHA-bound live evidence exists (`check-verification-evidence.mjs`).
- **A role map vs a render map.** `BATCH12_WAVE_C_ROLE` / `BATCH13_WORKER_RIGHTS_ROLE` are
  *role* maps (id → role); the cohort above is a *render* map (id → render fn). If the implementer
  prefers the role-map form, a matching renderer switch must exist for the panel.
- **This document changes nothing.** `src/navigation/manifest.ts`, `src/views/ProductShellView.tsx`
  and every protected blob are untouched by this commit; `VERIFIED` stays **0/288**.
