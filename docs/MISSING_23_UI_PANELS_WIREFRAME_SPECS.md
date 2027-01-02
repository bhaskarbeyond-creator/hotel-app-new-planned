> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# AtithiOps V4 — Missing 23 UI Panels Wireframe & Implementation Specs

> **IMPORTANT BRANCH CAVEAT:** This read-only audit inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All file paths, line numbers, route contracts, and component tokens below reflect `origin/main` (`5e29188`) verbatim. Zero application source files were modified and zero runtime tests were claimed or executed.

---

## 1. Global Light-Mode, BigInt Paise, Accessibility & Localization Standard

All 23 panels below bind into `src/navigation/manifest.ts` (`planned()` -> `NOT_AVAILABLE` -> `wired()`), `src/navigation/v4HubUnifiedRegistry.ts`, and `src/views/ProductShellView.tsx` (note `ProductShellView.tsx:3153` currently skips `V4_HUB_UNIFIED_REGISTRY` when `user.role === 'ADMIN'`, which must be updated alongside wiring the 8 `ADMIN` panels).

1. **Light-Mode-Only `--ao-*` Design Tokens (`ui-kit/tokens/web.css`, `src/index.css`)**:
   - Use semantic CSS variables only: `bg-[var(--ao-canvas)]`, `bg-[var(--ao-surface)]`, `bg-[var(--ao-tonal)]`, `bg-[var(--ao-tonal-soft)]`, `border-[var(--ao-border)]`, `border-[var(--ao-border-strong)]`, `border-[var(--ao-border-control)]`, `text-[var(--ao-ink)]`, `text-[var(--ao-ink-soft)]`, `text-[var(--ao-muted)]`, `text-[var(--ao-inverse)]`, `bg-[var(--ao-petrol)]`, `bg-[var(--ao-petrol-dark)]`, `bg-[var(--ao-petrol-tint)]`, `border-[var(--ao-petrol-border)]`, `text-[var(--ao-brass)]`, `bg-[var(--ao-brass-tint)]`, `border-[var(--ao-brass-border)]`, and `--ao-success-*` / `--ao-warn-*` / `--ao-danger-*`.
   - **Strictly ZERO** dark-mode variant classes, zero raw color utilities (`bg-white`, `text-white`, `text-slate-*`, `text-gray-*`), and zero inline styles.
2. **Shared Primitives (`src/ui/index.ts`)**:
   - Compose `SurfaceCard`, `Button`, `StatusPill`, `MaskedIdentifierChip`, `SettlementWaterfall`, `ZeroFeeTrustShield`, `GstSplitDonut`, `MakerCheckerDiffCard`, `LanguageSelectorPill`, and `VenueGeofenceCard` (`src/components/VenueGeofenceCard.tsx`).
   - Use `DataTableShell` (`src/components/DataTableShell.tsx`) strictly for desktop `md:block` tables alongside a `md:hidden` `375px` stacked card view.
3. **BigInt Integer-Paise & Permanent `₹0` Worker Fee (`src/i18n/panIndiaFormat.ts`)**:
   - Never compute `(paise / 100).toFixed(2)` floating-point math. Always call `formatPaiseToInr(toExactBigIntPaise(rawPaise))` (`src/i18n/panIndiaFormat.ts:31,69`).
   - Always verify `assertZeroWorkerFee(workerFeePaise)` (`src/i18n/panIndiaFormat.ts:85`) before rendering worker settlement figures (`workerFeePaise === 0n`), and enforce **Direct Bank DBT** copy with **zero wallet balance** references.
   - Format all timestamps in IST via `formatIstTimestamp(iso, locale)` (`src/i18n/panIndiaFormat.ts:98`).
4. **`375px` Mobile Layout & `>= 44px` Touch Targets**:
   - Every interactive `<button>`, `<Button>`, `<input>`, `<select>`, tab, and pagination control requires `min-h-11` (`44px`), icon buttons `min-h-11 min-w-11`, and `.ao-focus` focus rings.
   - Cards stack `grid-cols-1 gap-3` on `375px` with `ao-tabular` (`tabular-nums`) for aligned figures and single `·` metadata separators (zero pill clutter).
5. **Accessible States & Live Regions**:
   - Render `role="status"` (`aria-live="polite"`) for loading (`aria-busy="true"`), empty, offline/queued-sync, and read-only banner states; `role="alert"` (`aria-live="assertive"`) for validation, `409 VERSION_CONFLICT`, `403 FORBIDDEN`, and `503` fail-closed states.
   - Use `<h2>` for the panel title and `<h3>` for section/card headings inside `ProductShellView` `<main>`.
6. **5-Language i18n (`en`, `te`, `hi`, `ta`, `kn`)**:
   - On `origin/main` (`5e29188`), `src/i18n/` ships `en.ts`, `te.ts`, and `hi.ts`, and `user_locale_preferences` (`server/waveOApi.ts:1207`) + `PanIndiaTimeLocale` (`src/i18n/panIndiaFormat.ts:12`) support `en`/`te`/`hi` only. The `ta` and `kn` keys specified below form the additive localization pack requiring matching `ta.ts`/`kn.ts` modules and PG16 locale constraint expansion.
   - Tamil (`ta`) and Kannada (`kn`) copy uses formal respectful register (`நீங்கள்` / `ನೀವು`), concise CTAs calibrated for `375px` button widths, and Indic-safe `leading-relaxed` line heights.

---

## 2. Coverage Matrix (23 Server-Only Destinations)

| # | Surface | Manifest ID (`src/navigation/manifest.ts`) | Panel Component | Primary Backend Contract & Status |
|---|---|---|---|---|
| 1 | ADMIN | `admin.finance.payout-batches` (`L237`) | `PayoutBatchQueuePanel` | `GET /api/payouts/reconcile`, `POST /api/payouts/claim` (`server/index.ts:2222,2369`) — note legacy role cleanup needed |
| 2 | ADMIN | `admin.finance.dead-letter` (`L238`) | `DeadLetterOutboxPanel` | `GET /api/v1/finance-reports/dead-letter-review` (`waveJApi.ts:464`), `GET /api/v1/governance/outbox/dead-letter` (`waveFApi.ts`) |
| 3 | ADMIN | `admin.finance.credit-notes` (`L239`) | `AdminAdjustmentNotesPanel` | `GET/POST /api/v1/commercial/adjustment-notes` (`waveEApi.ts:779-944`) |
| 4 | ADMIN | `admin.adapters.webhooks` (`L327`) | `WebhookDeliveryLogPanel` | `GET /api/wave-s/integrations/webhook-events` (`waveSApi.ts:1247`), `033` DDL (`PENDING_EXTERNAL_GATE`) |
| 5 | ADMIN | `admin.adapters.payments` (`L329`) | `PaymentRailHealthPanel` | `GET /api/wave-s/integrations/razorpay-sandbox` (`waveSApi.ts:1221`) |
| 6 | ADMIN | `admin.tenants.rollouts` (`L342`) | `FeatureFlagRolloutPanel` | `GET /api/wave-u/admin/feature-flags*`, `POST /propose`, `POST /:id/decide` (`waveUApi.ts:819-960`) |
| 7 | ADMIN | `admin.team-leads.roster` (`L267`) | `AdminCaptainSweepPanel` | `GET /api/wave-x/team-leads`, `POST /api/wave-x/team-leads/no-show-sweep` (`waveXApi.ts:1024`) |
| 8 | ADMIN | `admin.disputes.recovery-ledger` (`L285`) | `DisputeRecoverySplitPanel` | `GET /api/v1/disputes/cases/:id/split` (`waveIApi.ts:882`), `GET .../event-profitability` (`waveJApi.ts:611`) |
| 9 | BUYER | `buyer.venues.zones` (`L436`) | `BuyerVenueZoneConfigPanel` | `GET/POST /api/v1/onboarding/venues`, `PATCH /api/v1/onboarding/venues/:id` (`waveOApi.ts:865`) |
| 10 | BUYER | `buyer.venues.map` (`L435`) | `BuyerVenueMapPanel` | `GET /api/v1/onboarding/venues` (`waveOApi.ts`) + `GET /api/v1/venues/coverage` (`attendanceCoverageApi.ts:748`) |
| 11 | BUYER | `buyer.invoices.gst-downloads` (`L466`) | `BuyerGstInvoiceDownloadPanel` | `GET /api/v1/commercial/invoices` (`waveEApi.ts:629`), `POST /api/invoices/draft-pdf` (`server/index.ts:1363`) |
| 12 | BUYER | `buyer.invoices.credit-notes` (`L468`) | `BuyerAdjustmentNotesPanel` | `GET /api/v1/commercial/adjustment-notes` (`waveEApi.ts:785`, buyer-scoped) |
| 13 | BUYER | `buyer.invoices.payment-status` (`L469`) | `BuyerPrepaidCreditsOrdersPanel` | `GET /api/v1/commercial/credits/balance` (`waveEApi.ts:949`), `POST /api/sponsor/reservations`, `POST /api/integrations/razorpay/orders` (`server/index.ts:1278,2547`) |
| 14 | BUYER | `buyer.bookings.quotes` (`L395`) | `BuyerQuoteFloorSignoffPanel` | `GET /api/v1/ops-views/buyer/event-quotes` (`waveLApi.ts:459`), `POST /api/overrides/sign` (`server/index.ts:1768`) |
| 15 | BUYER | `buyer.gate.supervisor-pad` (`L409`) | `BuyerShiftChatGatePanel` | `POST /api/chat/sanitize`, `POST /api/chat/messages`, `POST /api/qr/mint` (`server/index.ts:1597,2061,2462`) |
| 16 | AGENCY | `agency.settlements.summary` (`L677`) | `AgencySettlementEvaluatorPanel` | `GET /api/v1/final-views/agency/payout-ledger` (`waveNApi.ts:362`), `POST /api/settlements/evaluate` (`server/index.ts:1855`) |
| 17 | AGENCY | `agency.settlements.invoices` (`L678`) | `AgencyGstInvoicesPanel` | `GET /api/v1/commercial/invoices` (`waveEApi.ts:629`), `POST /api/invoices/draft-pdf` (`server/index.ts:1363`) |
| 18 | AGENCY | `agency.standby.callouts` (`L706`) | `AgencyStandbyCalloutPanel` | `032` DDL (`API_PENDING`), `GET/POST /api/wave-s/agency/roster-blasts` (`waveSApi.ts:540-755`) |
| 19 | AGENCY | `agency.jobs.open-bids` (`L574`) | `AgencyBiddingDiscoveryPanel` | `GET /api/wave-s/marketplace/bidding-discovery`, `supply-density` (`waveSApi.ts:897,990`), `POST /api/v1/quotes` (`standbyReplacementApi.ts`) |
| 20 | WORKER | `worker.account.language` (`L845`) | `WorkerLanguagePreferencePanel` | `GET/PUT /api/v1/onboarding/locale` (`waveOApi.ts:1160`) |
| 21 | WORKER | `worker.account.data-copy` (`L848`) | `WorkerDpdpDataCopyPanel` | `GET/POST /api/v1/governance/dpdp-requests` (`waveFApi.ts:514`), `export-bundle`, `erasure-dry-run` (`waveSApi.ts:1061,1153`) |
| 22 | WORKER | `worker.earnings.zero-fee` (`L774`) | `WorkerZeroFeeBreakdownPanel` | `GET /api/wave-s/worker/payout-tracker` (`waveSApi.ts:432`), `earnings-summary` (`waveKApi.ts:899`), `payout-status` (`waveDApi.ts:690`) |
| 23 | WORKER | `worker.shift.captain` (`L743`) | `WorkerCaptainCommsPanel` | `GET /api/wave-x/team-leads`, `POST /api/wave-x/opt-in` (`waveXApi.ts:937`), `POST /api/chat/messages` (`server/index.ts:2462`) |

---

## 3. Detailed Panel Wireframe Specs (1–23)

### Panel 1: `admin.finance.payout-batches` (`PayoutBatchQueuePanel`)

- **Manifest & Mount**: `ADMIN` · `admin-finance` (`src/navigation/manifest.ts:237`). Remove misbinding to read-only `FinanceReportsPanel` (`src/navigation/v4HubUnifiedRegistry.ts:158`) and allow `ADMIN` hub dispatch in `src/views/ProductShellView.tsx:3153`.
- **Backend & Security Gap**: `GET /api/payouts/reconcile` (`server/index.ts:2222-2367`) & `POST /api/payouts/claim` (`server/index.ts:2369-2460`). Both enforce `rejectCrossAudienceOnEnginePayoutRoute`, currently include an extra non-4-role token alongside `ADMIN` (`L2232, L2379` — must restrict to `['ADMIN']`), and require engine Bearer auth (`sessionSecret`); mount behind an `ADMIN` product-session proxy route before browser invocation.
- **Fields & BigInt Formatting**:
  - Counters (read-only `ao-tabular`): `pendingCount`, `dispatchingCount`, `retryWaitCount`, `succeededCount`, `deadLetterCount`, `staleLeaseCount`, `missingUtrCount`, `ambiguousOutcomeCount`, `unmatchedWebhookCount`.
  - Paise totals via `formatPaiseToInr(toExactBigIntPaise(val))`: `totalSucceededPaise`, `reversalOutstandingPaise`, `netDisbursedPaise`. Fixed `assertZeroWorkerFee(0n)` badge.
  - Health booleans: `outboxConsistent`, `fullySettled` (`StatusPill`: `success` / `warn` / `danger`).
  - Claim control inputs (`>= 44px`): `limit` (`1..50`), `leaseSeconds` (optional safe int), `reclaimExpired: false`.
- **Component Skeleton (Light-Mode `--ao-*`, `375px` Stack, `>=44px` Controls)**:
```tsx
<section aria-labelledby="payout-batch-heading" className="space-y-4 text-[var(--ao-ink)]">
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <div>
      <h2 id="payout-batch-heading" className="text-xl font-bold leading-snug">{t('panel.payoutBatches.title')}</h2>
      <p className="text-sm text-[var(--ao-muted)] leading-relaxed">{t('panel.payoutBatches.subtitle')}</p>
    </div>
    <Button variant="secondary" size="md" onClick={refresh} disabled={loading}>{t('common.refresh')}</Button>
  </div>
  <ZeroFeeTrustShield feeLabel={ZERO_WORKER_FEE_LABEL} headline={t('common.zeroFeeDbtGuarantee')} />
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
    <SurfaceCard padding="md" elevation="flat">
      <div className="text-xs font-semibold text-[var(--ao-muted)]">{t('panel.payoutBatches.netDisbursed')}</div>
      <div className="mt-1 text-lg font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(data.netDisbursedPaise))}</div>
    </SurfaceCard>
    <SurfaceCard padding="md" elevation="flat">
      <div className="text-xs font-semibold text-[var(--ao-muted)]">{t('panel.payoutBatches.reversals')}</div>
      <div className="mt-1 text-lg font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(data.reversalOutstandingPaise))}</div>
    </SurfaceCard>
    <SurfaceCard padding="md" elevation="flat">
      <div className="text-xs font-semibold text-[var(--ao-muted)]">{t('panel.payoutBatches.queueHealth')}</div>
      <div className="mt-1"><StatusPill tone={data.fullySettled ? 'success' : 'warn'}>{data.fullySettled ? t('panel.payoutBatches.settled') : t('panel.payoutBatches.attention')}</StatusPill></div>
    </SurfaceCard>
  </div>
  <SurfaceCard padding="md" tone="tonal">
    <form onSubmit={handleClaim} className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
      <label className="block text-sm font-medium">
        <span>{t('panel.payoutBatches.batchLimit')}</span>
        <input type="number" min={1} max={50} value={limit} onChange={(e) => setLimit(Number(e.target.value))}
          className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-[var(--ao-ink)] ao-focus" />
      </label>
      <Button type="submit" variant="primary" size="md" className="w-full sm:w-auto" loading={claiming}>{t('panel.payoutBatches.claimDue')}</Button>
    </form>
  </SurfaceCard>
  <div role="status" aria-live="polite" className="sr-only">{statusAnnouncement}</div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.payoutBatches.title` | Payout Batch Monitor | చెల్లింపు బ్యాచ్ మానిటర్ | भुगतान बैच मॉनिटर | ஊதியத் தொகுப்பு கண்காணிப்பு | ಪಾವತಿ ಬ್ಯಾಚ್ ಮೇಲ್ವಿಚಾರಣೆ |
| `panel.payoutBatches.netDisbursed` | Net DBT Disbursed | నికర DBT పంపిణీ | शुद्ध DBT संवितरण | நிகர DBT பட்டுவாடா | ನಿವ್ವಳ DBT ವಿತರಣೆ |
| `panel.payoutBatches.claimDue` | Claim Due Batch | బకాయి బ్యాచ్ క్లెయిమ్ | देय बैच क्लेम करें | நிலுவை தொகுப்பைக் கோரு | ಬಾಕಿ ಬ್ಯಾಚ್ ಕ್ಲೈಮ್ ಮಾಡಿ |
| `common.zeroFeeDbtGuarantee` | ₹0 worker fee · Direct Bank DBT | ₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT | ₹0 श्रमिक शुल्क · सीधा बैंक DBT | ₹0 பணியாளர் கட்டணம் · நேரடி வங்கி DBT | ₹0 ಕಾರ್ಮಿಕ ಶುಲ್ಕ · ನೇರ ಬ್ಯಾಂಕ್ DBT |

---

### Panel 2: `admin.finance.dead-letter` (`DeadLetterOutboxPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-finance` (`src/navigation/manifest.ts:238`) -> lazy-mount `DeadLetterOutboxPanel`.
- **Backend**: `GET /api/v1/finance-reports/dead-letter-review` (`server/waveJApi.ts:464-562`), `GET /api/v1/governance/outbox/dead-letter` (`server/waveFApi.ts:940`), plus reclaim trigger `POST /api/payouts/claim` with `{ reclaimExpired: true, limit, leaseSeconds }` (`server/index.ts:2428-2442`).
- **Fields**: Notification dead-letters `items[]` (`id`, `templateKey`, `purpose`, `locale`, `status: 'FAILED'`, `attempts`, `maxAttempts`, `createdAt`), Payout dead-letters `payoutDeadLetters[]` (`id`, `idempotencyKey`, `amountPaise` via `formatPaiseToInr`, `channel`, `attempts`, `maxAttempts`, `lastError` pre-redacted by `redactLastError`, `createdAt`), `payoutOutboxAccessible` boolean badge, `nextCursor`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="dlq-heading" className="space-y-4 text-[var(--ao-ink)]">
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <h2 id="dlq-heading" className="text-xl font-bold">{t('panel.deadLetter.title')}</h2>
    <Button variant="secondary" size="md" onClick={handleReclaimExpired} disabled={!canReclaim}>{t('panel.deadLetter.reclaimExpired')}</Button>
  </div>
  {error && <div role="alert" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-3 text-sm text-[var(--ao-danger-fg)]">{error}</div>}
  <div className="grid grid-cols-1 gap-3 md:hidden">
    {payoutDeadLetters.map((row) => (
      <SurfaceCard key={row.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(row.amountPaise))}</span>
          <StatusPill tone="danger">{row.channel}</StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {t('panel.deadLetter.attempts')}: {row.attempts}/{row.maxAttempts} · {formatIstTimestamp(row.createdAt, locale)}
        </p>
        <MaskedIdentifierChip label="Idem" maskedValue={row.idempotencyKey} className="mt-2" />
        {row.lastError && <p className="mt-2 text-xs text-[var(--ao-ink-soft)] leading-relaxed">{row.lastError}</p>}
      </SurfaceCard>
    ))}
  </div>
  <div className="hidden md:block">
    <DataTableShell title={t('panel.deadLetter.title')} rows={payoutDeadLetters} columns={columns} />
  </div>
  {nextCursor && <Button variant="ghost" size="md" onClick={loadMore} className="w-full sm:w-auto">{t('common.loadMore')}</Button>}
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.deadLetter.title` | Dead-Letter Review | డెడ్-లెటర్ సమీక్ష | डेड-लेटर समीक्षा | டெட்-லெட்டர் மதிப்பாய்வு | ಡೆಡ್-ಲೆಟರ್ ಪರಿಶೀಲನೆ |
| `panel.deadLetter.reclaimExpired` | Reclaim Expired Leases | గడువు ముగిసిన లీజులను తిరిగి పొందండి | समाप्त लीज़ पुनः प्राप्त करें | காலாவதியான குத்தகையை மீட்கவும் | ಅವಧಿ ಮುಗಿದ ಲೀಸ್ ಮರುಪಡೆಯಿರಿ |
| `panel.deadLetter.attempts` | Attempts | ప్రయత్నాలు | प्रयास | முயற்சிகள் | ಪ್ರಯತ್ನಗಳು |

---

### Panel 3: `admin.finance.credit-notes` (`AdminAdjustmentNotesPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-finance` (`src/navigation/manifest.ts:239`). Replace read-only `FinanceReportsPanel` binding (`src/navigation/v4HubUnifiedRegistry.ts:170`).
- **Backend**: `GET / POST /api/v1/commercial/adjustment-notes` (`server/waveEApi.ts:779-944`). Rule 46 sequential `CN`/`DN`, Indian FY validation, CN cumulative guard (`409 NOTE_EXCEEDS_INVOICE`), PII blocker (`400 NOTES_CONTAIN_PII`).
- **Fields**: Display (`id`, `invoiceId`, `noteKind`: `'CN' | 'DN'`, `fyCode`, `noteNumber`, `amountPaise` via `formatPaiseToInr`, `reason`, `issueDate`). Form (`invoiceId` UUID, `noteKind` radio `44px`, `amountPaise` whole integer paise input + live `formatPaiseToInr` preview, `issueDate`, `reason` max 300 chars).
- **Component Skeleton**:
```tsx
<section aria-labelledby="admin-cn-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="admin-cn-heading" className="text-xl font-bold">{t('panel.creditNotes.adminTitle')}</h2>
  <SurfaceCard padding="md" tone="tonal">
    <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="block text-sm font-medium">
        <span>{t('panel.creditNotes.invoiceId')}</span>
        <input required value={form.invoiceId} onChange={onChange('invoiceId')} className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <fieldset className="flex gap-2 items-end">
        {(['CN', 'DN'] as const).map((k) => (
          <Button key={k} type="button" variant={form.noteKind === k ? 'primary' : 'secondary'} size="md" onClick={() => setKind(k)} className="flex-1">{k}</Button>
        ))}
      </fieldset>
      <label className="block text-sm font-medium">
        <span>{t('panel.creditNotes.amountPaise')} ({previewInr})</span>
        <input type="number" min={1} step={1} required value={form.amountPaise} onChange={onChange('amountPaise')} className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-tabular ao-focus" />
      </label>
      <label className="block text-sm font-medium">
        <span>{t('panel.creditNotes.issueDate')}</span>
        <input type="date" required value={form.issueDate} onChange={onChange('issueDate')} className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <label className="block text-sm font-medium sm:col-span-2">
        <span>{t('panel.creditNotes.reason')}</span>
        <input required maxLength={300} value={form.reason} onChange={onChange('reason')} className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <Button type="submit" variant="primary" size="md" loading={submitting} className="w-full sm:w-auto">{t('panel.creditNotes.issueNote')}</Button>
    </form>
  </SurfaceCard>
  <div className="grid grid-cols-1 gap-3">
    {items.map((n) => (
      <SurfaceCard key={n.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{n.noteNumber}</span>
          <StatusPill tone={n.noteKind === 'CN' ? 'info' : 'warn'}>{n.noteKind}</StatusPill>
        </div>
        <div className="mt-1 text-base font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(n.amountPaise))}</div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] leading-relaxed">{n.fyCode} · {n.issueDate} · {n.reason}</p>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.creditNotes.adminTitle` | Credit & Debit Notes | క్రెడిట్ & డెబిట్ నోట్స్ | क्रेडिट और डेबिट नोट | கடன் & பற்று குறிப்புகள் | ಕ್ರೆಡಿಟ್ ಮತ್ತು ಡೆಬಿಟ್ ನೋಟ್‌ಗಳು |
| `panel.creditNotes.issueNote` | Issue GST Note | GST నోట్ జారీ చేయండి | GST नोट जारी करें | GST குறிப்பை வெளியிடு | GST ನೋಟ್ ನೀಡಿ |
| `panel.creditNotes.amountPaise` | Amount (Paise) | మొత్తం (పైసలు) | राशि (पैसे) | தொகை (பைசா) | ಮೊತ್ತ (ಪೈಸೆ) |

---

### Panel 4: `admin.adapters.webhooks` (`WebhookDeliveryLogPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-adapters` (`src/navigation/manifest.ts:327`).
- **Backend**: `GET /api/wave-s/integrations/webhook-events` (`server/waveSApi.ts:1247-1295`), `POST /api/webhooks/razorpay` (`server/index.ts:1435`), and migration `033_v4_08s5_s6_security_provider_pipeline.sql` (`provider_webhook_events`, `provider_webhook_attempts`, `provider_webhook_latest_status`). Shows explicit `PENDING_EXTERNAL_GATE` notice when live webhook secrets are inactive.
- **Fields**: `id`, `provider`, `eventType`, `signatureVerified`, `httpStatus`, `payloadSha256` (truncated via `MaskedIdentifierChip`), `receivedAt`, `nextCursor`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="webhooks-heading" className="space-y-4 text-[var(--ao-ink)]">
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <h2 id="webhooks-heading" className="text-xl font-bold">{t('panel.webhooks.title')}</h2>
    <StatusPill tone="warn">{t('common.pendingExternalGate')}</StatusPill>
  </div>
  <div className="grid grid-cols-1 gap-3 md:hidden">
    {events.map((ev) => (
      <SurfaceCard key={ev.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{ev.provider} · {ev.eventType}</span>
          <StatusPill tone={ev.signatureVerified ? 'success' : 'danger'}>
            {ev.signatureVerified ? t('panel.webhooks.sigOk') : t('panel.webhooks.sigFail')}
          </StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">HTTP {ev.httpStatus} · {formatIstTimestamp(ev.receivedAt, locale)}</p>
        <MaskedIdentifierChip label="SHA256" maskedValue={ev.payloadSha256.slice(0, 12) + '…'} className="mt-2" />
      </SurfaceCard>
    ))}
  </div>
  <div className="hidden md:block">
    <DataTableShell title={t('panel.webhooks.title')} rows={events} columns={columns} />
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.webhooks.title` | Webhook Delivery Log | వెబ్‌హుక్ డెలివరీ లాగ్ | वेबहुक डिलीवरी लॉग | வெப்ஹூக் அனுப்புகைப் பதிவு | ವೆಬ್‌ಹುಕ್ ವಿತರಣಾ ಲಾಗ್ |
| `panel.webhooks.sigOk` | HMAC Valid | HMAC చెల్లుబాటు | HMAC मान्य | HMAC சரியானது | HMAC ಮಾನ್ಯವಾಗಿದೆ |
| `panel.webhooks.sigFail` | Rejected | తిరస్కరించబడింది | अस्वीकृत | நிராகரிக்கப்பட்டது | ತಿರಸ್ಕರಿಸಲಾಗಿದೆ |

---

### Panel 5: `admin.adapters.payments` (`PaymentRailHealthPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-adapters` (`src/navigation/manifest.ts:329`).
- **Backend**: `GET /api/wave-s/integrations/razorpay-sandbox` (`server/waveSApi.ts:1221-1244`). Strictly read-only booleans (`source: 'ENV_FLAGS_ONLY'`); zero raw secrets or key prefixes returned.
- **Fields**: `mode: 'SANDBOX_READ_ONLY'`, `liveSettlementEnabled`, `razorpayKeyIdConfigured`, `razorpayKeySecretConfigured`, `razorpayWebhookSecretConfigured`, `razorpayPaymentsWebhookSecretConfigured`, `razorpayXKeyIdConfigured`, `razorpayXKeySecretConfigured`, `razorpayXAccountConfigured`, `whatsappTokenConfigured`, `whatsappWebhookVerifyConfigured`, `whatsappAppSecretConfigured`, `checkedAtUtc` (IST formatted).
- **Component Skeleton**:
```tsx
<section aria-labelledby="rail-health-heading" className="space-y-4 text-[var(--ao-ink)]">
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <h2 id="rail-health-heading" className="text-xl font-bold">{t('panel.paymentHealth.title')}</h2>
    <Button variant="secondary" size="md" onClick={refresh}>{t('common.refresh')}</Button>
  </div>
  <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-brass-border)] bg-[var(--ao-brass-tint)] p-3 text-sm text-[var(--ao-brass)]">
    {t('panel.paymentHealth.sandboxNotice')} · {formatIstTimestamp(health.checkedAtUtc, locale)}
  </div>
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {flagEntries.map(([flagName, isConfigured]) => (
      <SurfaceCard key={flagName} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{flagName}</span>
          <StatusPill tone={isConfigured ? 'success' : 'warn'}>
            {isConfigured ? t('common.configured') : t('common.notConfigured')}
          </StatusPill>
        </div>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.paymentHealth.title` | Payment Rail Health | పేమెంట్ రైల్ స్థితి | भुगतान रेल स्वास्थ्य | கட்டண வழிமுறை நிலை | ಪಾವತಿ ಮಾರ್ಗದ ಸ್ಥಿತಿ |
| `panel.paymentHealth.sandboxNotice` | Sandbox read-only flags · Live DBT gated | శాండ్‌బాక్స్ రీడ్-ఓన్లీ ఫ్లాగ్‌లు · లైవ్ DBT గేటెడ్ | सैंडबॉक्स रीड-ओनली फ्लैग · लाइव DBT गेटेड | சோதனை நிலைக் கொடிகள் · நேரடி DBT பூட்டப்பட்டது | ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್ ಸ್ಥಿತಿ · ನೇರ DBT ನಿರ್ಬಂಧಿತ |
| `common.configured` | Configured | కాన్ఫిగర్ చేయబడింది | कॉन्फ़िगर किया गया | அமைக்கப்பட்டது | ಕಾನ್ಫಿಗರ್ ಆಗಿದೆ |
| `common.notConfigured` | Pending | పెండింగ్ | लंबित | நிலுவையில் | ಬಾಕಿ ಇದೆ |

---

### Panel 6: `admin.tenants.rollouts` (`FeatureFlagRolloutPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-tenants` (`src/navigation/manifest.ts:342`). Expose Wave U rollout check & Maker-Checker approval directly for `ADMIN`.
- **Backend**: `GET /api/wave-u/admin/feature-flags`, **`GET /api/wave-u/admin/feature-flags/check?key=`** (`server/waveUApi.ts:819-847`, 0 UI callers), `POST /api/wave-u/admin/feature-flags/propose`, `POST /api/wave-u/admin/feature-flags/:id/decide` (`X-MFA-Step-Up` header + `Maker != Checker` enforced).
- **Fields**: `id`, `flagKey`, `enabled`, `pendingEnabled`, `changeStatus`, `requestedBy`, `approvedBy`, `reason`, `rowVersion`, `updatedAt`; quick check input `key` (`^[a-z][a-z0-9_]{2,48}$`) -> `{ flagKey, enabled, exists, changeStatus }`; Propose & Decide Maker-Checker diff (`MakerCheckerDiffCard`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="rollouts-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="rollouts-heading" className="text-xl font-bold">{t('panel.rollouts.title')}</h2>
  <SurfaceCard padding="md" tone="tonal">
    <form onSubmit={handleQuickCheck} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className="flex-1 text-sm font-medium">
        <span>{t('panel.rollouts.checkFlagKey')}</span>
        <input value={checkKey} onChange={(e) => setCheckKey(e.target.value)} placeholder="multi_hotel_bidding"
          className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <Button type="submit" variant="secondary" size="md">{t('panel.rollouts.checkBtn')}</Button>
    </form>
    {checkResult && (
      <div role="status" className="mt-3 text-sm text-[var(--ao-ink-soft)]">
        {checkResult.flagKey} · {checkResult.enabled ? t('common.enabled') : t('common.disabled')} · {checkResult.changeStatus ?? 'NONE'}
      </div>
    )}
  </SurfaceCard>
  <div className="grid grid-cols-1 gap-3">
    {flags.map((flag) => (
      <MakerCheckerDiffCard key={flag.id} title={flag.flagKey} statusLabel={flag.changeStatus}
        makerLabel={flag.requestedBy} isSelfApprovalBlocked={flag.requestedBy === currentUserId}
        diffs={[{ label: t('panel.rollouts.stateLabel'), currentValue: String(flag.enabled), proposedValue: String(flag.pendingEnabled) }]}
        onApprove={flag.changeStatus === 'PENDING' && flag.requestedBy !== currentUserId ? () => handleDecide(flag, 'APPROVED') : undefined}
        onReject={flag.changeStatus === 'PENDING' && flag.requestedBy !== currentUserId ? () => handleDecide(flag, 'REJECTED') : undefined} />
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.rollouts.title` | Staged Rollout Rules | దశలవారీ రోల్అవుట్ నియమాలు | चरणबद्ध रोलआउट नियम | படிப்படியான வெளியீட்டு விதிகள் | ಹಂತ ಹಂತದ ಬಿಡುಗಡೆ ನಿಯಮಗಳು |
| `panel.rollouts.checkFlagKey` | Inspect Flag Key | ఫ్లాగ్ కీని తనిఖీ చేయండి | फ़्लैग कुंजी जांचें | கொடி குறியீட்டை சரிபார்க்கவும் | ಫ್ಲ್ಯಾಗ್ ಕೀ ಪರಿಶೀಲಿಸಿ |
| `panel.rollouts.checkBtn` | Check Status | స్థితిని తనిఖీ చేయండి | स्थिति जांचें | நிலையைச் சரிபார் | ಸ್ಥಿತಿ ಪರಿಶೀಲಿಸಿ |

---

### Panel 7: `admin.team-leads.roster` (`AdminCaptainSweepPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-workforce` (`src/navigation/manifest.ts:267`).
- **Backend**: `GET /api/wave-x/team-leads`, **`POST /api/wave-x/team-leads/no-show-sweep`** (`server/waveXApi.ts:1024-1099`, 0 UI callers), `POST /api/wave-x/team-leads/nominate`.
- **Fields**: Captain list (`workerId`, `workerAlias`, `bookingId`, `leadOptIn`, `stipendPaise` & `boosterPaise` via `formatPaiseToInr`). No-show sweep form (`bookingId` optional for tenant-wide `ADMIN` sweep, `graceMinutes: 0..120`, `autoPromote` boolean toggle `>= 44px`). Sweep output (`flippedCount`, `promotedCount`, `fallbackCount`, `atRiskLeadIds[]`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="captains-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="captains-heading" className="text-xl font-bold">{t('panel.captains.title')}</h2>
  <SurfaceCard padding="md" tone="tonal">
    <form onSubmit={runNoShowSweep} className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
      <label className="block text-sm font-medium">
        <span>{t('panel.captains.graceMinutes')}</span>
        <input type="number" min={0} max={120} value={graceMinutes} onChange={(e) => setGraceMinutes(Number(e.target.value))}
          className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-tabular ao-focus" />
      </label>
      <label className="flex min-h-11 items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm font-medium">
        <input type="checkbox" checked={autoPromote} onChange={(e) => setAutoPromote(e.target.checked)} className="h-5 w-5" />
        <span>{t('panel.captains.autoPromote')}</span>
      </label>
      <Button type="submit" variant="primary" size="md" loading={sweeping}>{t('panel.captains.runSweep')}</Button>
    </form>
  </SurfaceCard>
  <div className="grid grid-cols-1 gap-3">
    {captains.map((c) => (
      <SurfaceCard key={`${c.bookingId}-${c.workerId}`} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{c.workerAlias}</span>
          <StatusPill tone={c.leadOptIn ? 'success' : 'neutral'}>{c.leadOptIn ? t('panel.captains.optedIn') : t('panel.captains.standby')}</StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {t('panel.captains.stipend')}: {formatPaiseToInr(toExactBigIntPaise(c.stipendPaise))} · {t('panel.captains.booster')}: {formatPaiseToInr(toExactBigIntPaise(c.boosterPaise))}
        </p>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.captains.title` | Captain Directory | కెప్టెన్ డైరెక్టరీ | कैप्टन निर्देशिका | குழுத் தலைவர் பட்டியல் | ತಂಡದ ನಾಯಕರ ಪಟ್ಟಿ |
| `panel.captains.runSweep` | Run No-Show Sweep | నో-షో స్వీప్ నడపండి | नो-शो स्वीप चलाएं | வராதவர் சரிபார்ப்பு இயக்கு | ಹಾಜರಾಗದವರ ಪರಿಶೀಲನೆ ನಡೆಸಿ |
| `panel.captains.autoPromote` | Auto-Promote Standby | స్టాండ్‌బైని ప్రమోట్ చేయండి | स्टैंडबाय को स्वतः पदोन्नत करें | காத்திருப்போரை தானாக உயர்த்து | ಸ್ಟ್ಯಾಂಡ್‌ಬೈ ಸ್ವಯಂ ಬಡ್ತಿ ನೀಡಿ |
| `panel.captains.stipend` | Captain Stipend | కెప్టెన్ స్టైఫండ్ | कैप्टन मानदेय | தலைவர் உதவித்தொகை | ನಾಯಕ ಭತ್ಯೆ |

---

### Panel 8: `admin.disputes.recovery-ledger` (`DisputeRecoverySplitPanel`)

- **Manifest & Mount**: `ADMIN` · `admin-disputes` (`src/navigation/manifest.ts:285`).
- **Backend**: `GET /api/v1/disputes/cases/:id/split` (`server/waveIApi.ts:882-923`) & `GET /api/v1/finance-reports/event-profitability` (`server/waveJApi.ts:611-735`). Enforces 55/45 split (`buyerPaise`, `agencyPaise`) and `workerFeeDeductionPaise === 0` (`workerPaise === 0`).
- **Fields**: `caseId`, `bookingTitle`, `status`, `disqualifiedZeroFee`, `claimedPaise`, `buyerPaise` (55%), `agencyPaise` (45%), `workerPaise: 0` (guarded by `assertZeroWorkerFee`), `latestCloseStatus`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="recovery-split-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="recovery-split-heading" className="text-xl font-bold">{t('panel.recoverySplit.title')}</h2>
  <ZeroFeeTrustShield feeLabel={ZERO_WORKER_FEE_LABEL} headline={t('panel.recoverySplit.workerProtected')} />
  <div className="grid grid-cols-1 gap-3">
    {splits.map((s) => {
      assertZeroWorkerFee(toExactBigIntPaise(s.workerFeeDeductionPaise));
      return (
        <SurfaceCard key={s.caseId} padding="md">
          <div className="flex items-center justify-between gap-2">
            <MaskedIdentifierChip label="Case" maskedValue={s.caseId.slice(0, 8)} />
            <StatusPill tone={s.disqualifiedZeroFee ? 'danger' : 'info'}>{s.status}</StatusPill>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3 text-sm ao-tabular">
            <div><span className="text-[var(--ao-muted)]">{t('panel.recoverySplit.buyer55')}: </span><strong>{formatPaiseToInr(toExactBigIntPaise(s.buyerPaise))}</strong></div>
            <div><span className="text-[var(--ao-muted)]">{t('panel.recoverySplit.agency45')}: </span><strong>{formatPaiseToInr(toExactBigIntPaise(s.agencyPaise))}</strong></div>
            <div><span className="text-[var(--ao-muted)]">{t('panel.recoverySplit.worker0')}: </span><strong>{ZERO_WORKER_FEE_INR}</strong></div>
          </div>
        </SurfaceCard>
      );
    })}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.recoverySplit.title` | Recovery Split Ledger | రికవరీ స్ప్లిట్ లెడ్జర్ | रिकवरी विभाजन बही | மீட்பு பகிர்வு கணக்கு | ಮರುಪಡೆಯುವಿಕೆ ವಿಭಜನೆ ಲೆಡ್ಜರ್ |
| `panel.recoverySplit.workerProtected` | Worker payout protected · ₹0 deduction | కార్మికుడి చెల్లింపు సురక్షితం · ₹0 తగ్గింపు | श्रमिक भुगतान सुरक्षित · ₹0 कटौती | பணியாளர் ஊதியம் பாதுகாப்பானது · ₹0 பிடித்தம் | ಕಾರ್ಮಿಕರ ಪಾವತಿ ಸುರಕ್ಷಿತ · ₹0 ಕಡಿತ |
| `panel.recoverySplit.buyer55` | Buyer Share (55%) | కొనుగోలుదారు వాటా (55%) | खरीदार हिस्सा (55%) | வாங்குபவர் பங்கு (55%) | ಖರೀದಿದಾರರ ಪಾಲು (55%) |
| `panel.recoverySplit.agency45` | Agency Share (45%) | ఏజెన్సీ వాటా (45%) | एजेंसी हिस्सा (45%) | முகமைப் பங்கு (45%) | ಏಜೆನ್ಸಿ ಪಾಲು (45%) |

---

### Panel 9: `buyer.venues.zones` (`BuyerVenueZoneConfigPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-venues` (`src/navigation/manifest.ts:436`).
- **Backend**: `GET / POST /api/v1/onboarding/venues` & **`PATCH /api/v1/onboarding/venues/:id`** (`server/waveOApi.ts:865-982`, 0 UI callers in `src/components/`, requires `expectedRowVersion` optimistic locking -> `409 VERSION_CONFLICT` and rejects raw PII/GPS).
- **Fields**: `id`, `venueLabel` (1..120 chars), `zoneCode`, `radiusMeters`, `active`, `rowVersion`, `updatedAt`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="venue-zones-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="venue-zones-heading" className="text-xl font-bold">{t('panel.venueZones.title')}</h2>
  <div className="grid grid-cols-1 gap-3">
    {venues.map((v) => (
      <SurfaceCard key={v.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">{v.venueLabel}</h3>
          <StatusPill tone={v.active ? 'success' : 'neutral'}>{v.active ? t('common.active') : t('common.inactive')}</StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {v.zoneCode} · {v.radiusMeters}m · v{v.rowVersion}
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" size="md" onClick={() => openEdit(v)}>{t('panel.venueZones.editZone')}</Button>
          <Button variant="ghost" size="md" onClick={() => toggleActive(v, v.rowVersion)}>
            {v.active ? t('panel.venueZones.pauseZone') : t('panel.venueZones.activateZone')}
          </Button>
        </div>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.venueZones.title` | Hall & Gate Zones | హాల్ & గేట్ జోన్‌లు | हॉल और गेट ज़ोन | மண்டபம் & வாயில் மண்டலங்கள் | ಹಾಲ್ ಮತ್ತು ಗೇಟ್ ವಲಯಗಳು |
| `panel.venueZones.editZone` | Edit Zone | జోన్ సవరించండి | ज़ोन संपादित करें | மண்டலத்தைத் திருத்து | ವಲಯವನ್ನು ತಿದ್ದುಪಡಿ ಮಾಡಿ |
| `panel.venueZones.pauseZone` | Pause Zone | జోన్ నిలిపివేయండి | ज़ोन रोकें | மண்டலத்தை நிறுத்து | ವಲಯ ವಿರಾಮಗೊಳಿಸಿ |

---

### Panel 10: `buyer.venues.map` (`BuyerVenueMapPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-venues` (`src/navigation/manifest.ts:435`). Wraps unmounted `VenueGeofenceCard` (`src/components/VenueGeofenceCard.tsx`).
- **Backend**: `GET /api/v1/onboarding/venues` (`waveOApi.ts`) + `GET /api/v1/venues/coverage` (`server/attendanceCoverageApi.ts:748-1027`). Exposes coarse `zoneCode`, `radiusMeters`, and k-anonymity (`k >= 5`) `suppressed` flag ONLY — zero raw GPS coordinates (`lat`/`lng`).
- **Fields**: `venueLabel`, `zoneCode`, `radiusMeters`, `active`, `coverageCount` / `band`, `suppressed`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="venue-map-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="venue-map-heading" className="text-xl font-bold">{t('panel.venueMap.title')}</h2>
  <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] p-3 text-sm text-[var(--ao-petrol-dark)]">
    {t('panel.venueMap.coarsePrivacyNote')}
  </div>
  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
    {venues.map((v) => (
      <SurfaceCard key={v.id} padding="md">
        <VenueGeofenceCard label={v.venueLabel} zoneCode={v.zoneCode} radiusMeters={v.radiusMeters} active={v.active} />
        <p className="mt-2 text-xs text-[var(--ao-muted)] ao-tabular">
          {v.suppressed ? t('panel.venueMap.kSuppressed') : `${v.coverageBand} · ${v.radiusMeters}m`}
        </p>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.venueMap.title` | Venue Map & Geofences | వేదిక మ్యాప్ & జియోఫెన్స్ | स्थल मानचित्र और जियोफ़ेंस | இடம் வரைபடம் & எல்லை | ಸ್ಥಳ ನಕ್ಷೆ ಮತ್ತು ಜಿಯೋಫೆನ್ಸ್ |
| `panel.venueMap.coarsePrivacyNote` | Coarse zone bands only · Raw GPS hidden | సాధారణ జోన్ బ్యాండ్‌లు మాత్రమే · GPS దాచబడింది | केवल सामान्य ज़ोन बैंड · सटीक GPS छिपा है | பொதுவான மண்டலம் மட்டும் · GPS மறைக்கப்பட்டது | ಸಾಮಾನ್ಯ ವಲಯ ಮಾತ್ರ · ನಿಖರ GPS ಮರೆಮಾಡಲಾಗಿದೆ |
| `panel.venueMap.kSuppressed` | Masked (fewer than 5 active scans) | మాస్క్ చేయబడింది (5 కంటే తక్కువ) | छिपा हुआ (5 से कम सक्रिय स्कैन) | மறைக்கப்பட்டது (5 க்கும் குறைவு) | ಮರೆಮಾಡಲಾಗಿದೆ (5 ಕ್ಕಿಂತ ಕಡಿಮೆ) |

---

### Panel 11: `buyer.invoices.gst-downloads` (`BuyerGstInvoiceDownloadPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-invoices` (`src/navigation/manifest.ts:466`). Replace broken `v4HubUnifiedRegistry.ts:194` mapping to ADMIN-only `FinanceReportsPanel` (`403`).
- **Backend**: `GET /api/v1/commercial/invoices` (`server/waveEApi.ts:629-686`, tenant + `org_user_id` scoped for `BUYER`) + `POST /api/invoices/draft-pdf` (`server/index.ts:1363-1433`, unconditionally forces `caApproved: false`; requires product-session auth bridge on `origin/main`).
- **Fields**: `id`, `invoiceNumber`, `fyCode`, `sacCode`, `gstRateBps`, `taxablePaise`, `gstPaise`, `totalPaise` (all via `formatPaiseToInr`), `issueDate`, `caApproved: false` draft watermark.
- **Component Skeleton**:
```tsx
<section aria-labelledby="buyer-gst-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="buyer-gst-heading" className="text-xl font-bold">{t('panel.buyerGst.title')}</h2>
  <div className="grid grid-cols-1 gap-3">
    {invoices.map((inv) => (
      <SurfaceCard key={inv.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{inv.invoiceNumber}</span>
          <StatusPill tone="info">{inv.fyCode}</StatusPill>
        </div>
        <p className="mt-1 text-base font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(inv.totalPaise))}</p>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {t('panel.buyerGst.taxable')}: {formatPaiseToInr(toExactBigIntPaise(inv.taxablePaise))} · GST: {formatPaiseToInr(toExactBigIntPaise(inv.gstPaise))} · SAC {inv.sacCode}
        </p>
        <div className="mt-3">
          <Button variant="secondary" size="md" onClick={() => downloadDraftPdf(inv)} className="w-full sm:w-auto">
            {t('panel.buyerGst.downloadDraftPdf')}
          </Button>
        </div>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.buyerGst.title` | GST Tax Downloads | GST పన్ను డౌన్‌లోడ్‌లు | GST कर डाउनलोड | GST வரி பதிவிறக்கங்கள் | GST ತೆರಿಗೆ ಡೌನ್‌ಲೋಡ್‌ಗಳು |
| `panel.buyerGst.downloadDraftPdf` | Download Draft PDF | డ్రాఫ్ట్ PDF డౌన్‌లోడ్ | ड्राफ़्ट PDF डाउनलोड करें | வரைவு PDF பதிவிறக்கவும் | ಕರಡು PDF ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ |
| `panel.buyerGst.taxable` | Taxable | పన్ను వర్తించేది | कर योग्य | வரி விதிக்கத்தக்க | ತೆರಿಗೆ ವಿಧಿಸಬಹುದಾದ |

---

### Panel 12: `buyer.invoices.credit-notes` (`BuyerAdjustmentNotesPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-invoices` (`src/navigation/manifest.ts:468`).
- **Backend**: `GET /api/v1/commercial/adjustment-notes` (`server/waveEApi.ts:785-840`, tenant-scoped and restricted via `EXISTS (... i.org_user_id = principal.userId)`).
- **Fields**: `id`, `invoiceId`, `noteKind` (`'CN' | 'DN'`), `fyCode`, `noteNumber`, `amountPaise` (`formatPaiseToInr`), `reason`, `issueDate`, `nextCursor`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="buyer-cn-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="buyer-cn-heading" className="text-xl font-bold">{t('panel.buyerCn.title')}</h2>
  {notes.length === 0 && <SurfaceCard padding="md" tone="tonal"><p role="status" className="text-sm text-[var(--ao-muted)]">{t('panel.buyerCn.empty')}</p></SurfaceCard>}
  <div className="grid grid-cols-1 gap-3">
    {notes.map((n) => (
      <SurfaceCard key={n.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{n.noteNumber}</span>
          <StatusPill tone={n.noteKind === 'CN' ? 'success' : 'warn'}>{n.noteKind}</StatusPill>
        </div>
        <div className="mt-1 text-base font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(n.amountPaise))}</div>
        <p className="mt-1 text-xs text-[var(--ao-muted)]">{n.issueDate} · {n.reason}</p>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.buyerCn.title` | Adjustment Notes | సర్దుబాటు నోట్స్ | समायोजन नोट्स | சரிசெய்தல் குறிப்புகள் | ಹೊಂದಾಣಿಕೆ ನೋಟ್‌ಗಳು |
| `panel.buyerCn.empty` | No credit or debit notes issued. | క్రెడిట్ లేదా డెబిట్ నోట్స్ లేవు. | कोई क्रेडिट या डेबिट नोट जारी नहीं हुआ। | கடன் அல்லது பற்று குறிப்புகள் இல்லை. | ಯಾವುದೇ ಕ್ರೆಡಿಟ್ ಅಥವಾ ಡೆಬಿಟ್ ನೋಟ್‌ಗಳಿಲ್ಲ. |

---

### Panel 13: `buyer.invoices.payment-status` (`BuyerPrepaidCreditsOrdersPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-invoices` (`src/navigation/manifest.ts:469`).
- **Backend**: `GET /api/v1/commercial/credits/balance` (`server/waveEApi.ts:949`), `POST /api/sponsor/reservations` (`server/index.ts:2547`, server-side tier pricing), and `POST /api/integrations/razorpay/orders` (`server/index.ts:1278`, fails closed `503 PAYABLE_VERIFICATION_REQUIRED` until payable verification lands; requires product-session bridge).
- **Fields**: Service credit ledger (`netBalancePaise`, `grantedPaise`, `consumedPaise`, `expiredPaise` via `formatPaiseToInr` — strictly non-cash closed-system B2B credits, never a worker balance), sponsor reservation form (`trialHotelRef`, `tierCode`, `idempotencyKey`), order gate status (`503 PAYABLE_VERIFICATION_REQUIRED`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="buyer-pay-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="buyer-pay-heading" className="text-xl font-bold">{t('panel.buyerPay.title')}</h2>
  <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-brass-border)] bg-[var(--ao-brass-tint)] p-3 text-sm text-[var(--ao-brass)]">
    {t('panel.buyerPay.payableGateNotice')}
  </div>
  <SurfaceCard padding="md">
    <div className="text-xs font-semibold text-[var(--ao-muted)]">{t('panel.buyerPay.prepaidCredits')}</div>
    <div className="mt-1 text-2xl font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(balance.netBalancePaise))}</div>
    <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
      {t('panel.buyerPay.granted')}: {formatPaiseToInr(toExactBigIntPaise(balance.grantedPaise))} · {t('panel.buyerPay.consumed')}: {formatPaiseToInr(toExactBigIntPaise(balance.consumedPaise))}
    </p>
  </SurfaceCard>
  <Button variant="secondary" size="md" onClick={reserveSponsorTier} className="w-full sm:w-auto">{t('panel.buyerPay.reserveSponsor')}</Button>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.buyerPay.title` | Settlement Status | సెటిల్‌మెంట్ స్థితి | निपटान स्थिति | தீர்வு நிலை | ಪಾವತಿ ಸ್ಥಿತಿ |
| `panel.buyerPay.prepaidCredits` | Non-Cash Service Credits | నాన్-క్యాష్ సర్వీస్ క్రెడిట్‌లు | नॉन-कैश सेवा क्रेडिट | பணமில்லா சேவை கடன் | ನಗದು ರಹಿತ ಸೇವಾ ಕ್ರೆಡಿಟ್ |
| `panel.buyerPay.reserveSponsor` | Reserve Sponsor Slot | స్పాన్సర్ స్లాట్ రిజర్వ్ | स्पॉन्सर स्लॉट आरक्षित करें | விளம்பர இடம் ஒதுக்கு | ಪ್ರಾಯೋಜಕ ಸ್ಲಾಟ್ ಕಾಯ್ದಿರಿಸಿ |
| `panel.buyerPay.payableGateNotice` | Live Razorpay order checkout gated pending verified payable ledger | ధృవీకరించబడిన పేయబుల్ లెడ్జర్ వరకు లైవ్ ఆర్డర్ గేటెడ్ | सत्यापित देय बही तक लाइव ऑर्डर गेटेड | சரிபார்க்கப்பட்ட கணக்கு வரை நேரடி ஆர்டர் நிறுத்தப்பட்டது | ಪರಿಶೀಲಿತ ಪಾವತಿ ಲೆಡ್ಜರ್ ವರೆಗೆ ಲೈವ್ ಆರ್ಡರ್ ನಿರ್ಬಂಧಿತ |

---

### Panel 14: `buyer.bookings.quotes` (`BuyerQuoteFloorSignoffPanel`)

- **Manifest & Mount**: `BUYER` · `buyer-bookings` (`src/navigation/manifest.ts:395`). Replace incomplete `CommercialOpsPanel` binding so quotes + signed floor override appear.
- **Backend**: `GET /api/v1/ops-views/buyer/event-quotes` (`server/waveLApi.ts:459-540`), `GET /api/v1/marketplace/quotes` (`waveCApi.ts`), & `POST /api/overrides/sign` (`server/index.ts:1768-1853` — requires server-side BFF route so `internalApiToken` / `overrideSigningSecret` never reach the browser).
- **Fields**: `quoteId`, `bookingId`, `bookingTitle`, `roleCode`, `agencyUserId`, `quotedRatePaise`, `headcount`, `estimatedTotalPaise`, `status`; Floor Override form (`tier`, `minAllowedArrPaise`, `expiresAtMs`, `reason`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="buyer-quotes-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="buyer-quotes-heading" className="text-xl font-bold">{t('panel.buyerQuotes.title')}</h2>
  <div className="grid grid-cols-1 gap-3">
    {quotes.map((q) => (
      <SurfaceCard key={q.quoteId} padding="md">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">{q.bookingTitle}</h3>
          <StatusPill tone={q.status === 'ACCEPTED' ? 'success' : 'info'}>{q.status}</StatusPill>
        </div>
        <p className="mt-1 text-base font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(q.estimatedTotalPaise))}</p>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {q.roleCode} · {q.headcount} × {formatPaiseToInr(toExactBigIntPaise(q.quotedRatePaise))}
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button variant="primary" size="md" onClick={() => acceptQuote(q.quoteId)}>{t('panel.buyerQuotes.acceptQuote')}</Button>
          <Button variant="secondary" size="md" onClick={() => openFloorOverride(q)}>{t('panel.buyerQuotes.requestOverride')}</Button>
        </div>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.buyerQuotes.title` | Quote Comparison | కొటేషన్ పోలిక | कोटेशन तुलना | விலைப்புள்ளி ஒப்பீடு | ದರಪಟ್ಟಿ ಹೋಲಿಕೆ |
| `panel.buyerQuotes.acceptQuote` | Accept Quote | కొటేషన్ అంగీకరించండి | कोटेशन स्वीकार करें | விலைப்புள்ளியை ஏற்றுக்கொள் | ದರಪಟ್ಟಿಯನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ |
| `panel.buyerQuotes.requestOverride` | Sign Floor Override | ఫ్లోర్ ఓవర్రైడ్ సైన్ | फ़्लोर ओवरराइड साइन करें | குறைந்தபட்ச விலை அனுமதி | ಕನಿಷ್ಠ ದರ ಅನುಮೋದನೆ |

---

### Panel 15: `buyer.gate.supervisor-pad` (`BuyerShiftChatGatePanel`)

- **Manifest & Mount**: `BUYER` · `buyer-gate` (`src/navigation/manifest.ts:409`). Replace `v4HubUnifiedRegistry.ts:299` misbinding to `OpsEnginePanel`.
- **Backend**: `POST /api/chat/messages` (`server/index.ts:2462-2545`, 4-role session token), `POST /api/chat/sanitize` & `POST /api/qr/mint` (`server/index.ts:1597,2061` — require BFF session proxy so `internalApiToken` is never exposed to client JS).
- **Fields**: `shiftId`, `body`, `leakBlocked` (boolean), `leakCodes[]` (DLP redaction codes), `message.id`, `message.createdAt`, QR token (`venueId`, `assignmentId`, `ttlMs`, `jti`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="sup-pad-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="sup-pad-heading" className="text-xl font-bold">{t('panel.supervisorPad.title')}</h2>
  <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] p-3 text-sm text-[var(--ao-petrol-dark)]">
    {t('panel.supervisorPad.dlpNotice')}
  </div>
  <SurfaceCard padding="md">
    <form onSubmit={sendGateNote} className="space-y-3">
      <label className="block text-sm font-medium">
        <span>{t('panel.supervisorPad.shiftNote')}</span>
        <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)}
          className="mt-1 w-full min-h-[88px] rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] p-3 text-sm ao-focus" />
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" variant="primary" size="md" loading={sending}>{t('panel.supervisorPad.sendNote')}</Button>
        <Button type="button" variant="secondary" size="md" onClick={mintGateQr}>{t('panel.supervisorPad.mintGateQr')}</Button>
      </div>
    </form>
    {lastMessage?.leakBlocked && (
      <div role="alert" className="mt-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-3 text-xs text-[var(--ao-warn-fg)]">
        {t('panel.supervisorPad.contactRedacted')}: {lastMessage.leakCodes.join(', ')}
      </div>
    )}
  </SurfaceCard>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.supervisorPad.title` | Supervisor Sign-Off | సూపర్‌వైజర్ సైన్-ఆఫ్ | सुपरवाइज़र साइन-ऑफ़ | மேற்பார்வையாளர் ஒப்புதல் | ಮೇಲ್ವಿಚಾರಕರ ಸಹಿ |
| `panel.supervisorPad.sendNote` | Send Muster Note | మస్టర్ నోట్ పంపండి | मस्टर नोट भेजें | வருகைக் குறிப்பை அனுப்பு | ಹಾಜರಾತಿ ಟಿಪ್ಪಣಿ ಕಳುಹಿಸಿ |
| `panel.supervisorPad.mintGateQr` | Issue Gate QR | గేట్ QR జారీ | गेट QR जारी करें | நுழைவாயில் QR வழங்கு | ಗೇಟ್ QR ನೀಡಿ |
| `panel.supervisorPad.dlpNotice` | Phone & off-platform links are auto-redacted | ఫోన్ నంబర్లు & లింక్‌లు ఆటో-మాస్క్ చేయబడతాయి | फ़ोन और बाहरी लिंक स्वतः छिपाए जाते हैं | தொலைபேசி எண்கள் தானாக மறைக்கப்படும் | ಫೋನ್ ಸಂಖ್ಯೆಗಳು ಸ್ವಯಂ ಮರೆಮಾಡಲ್ಪಡುತ್ತವೆ |

---

### Panel 16: `agency.settlements.summary` (`AgencySettlementEvaluatorPanel`)

- **Manifest & Mount**: `AGENCY` · `agency-settlements` (`src/navigation/manifest.ts:677`). Replace broken `v4HubUnifiedRegistry.ts:212` mapping to `FinanceReportsPanel` (`403` for `AGENCY`).
- **Backend**: `GET /api/v1/final-views/agency/payout-ledger` (`server/waveNApi.ts:362-452`, `AGENCY` own-scoped) + `POST /api/settlements/evaluate` (`server/index.ts:1855-2059` via server BFF holding `internalApiToken` & `serverKycPepper`).
- **Fields**: `quoteId`, `bookingTitle`, `bookingStatus`, `quotedRatePaise`, `headcount`, `estimatedTotalPaise` (`formatPaiseToInr`), `latestShiftCloseStatus`, `decision` (`ALLOW_DBT_QUEUE` | `HOLD_FOR_MANUAL_REVIEW` | `BLOCK_SETTLEMENT`), `findings[]`, `workerFeePaise: 0` (`assertZeroWorkerFee(0n)`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="agency-settle-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="agency-settle-heading" className="text-xl font-bold">{t('panel.agencySettlement.title')}</h2>
  <ZeroFeeTrustShield feeLabel={ZERO_WORKER_FEE_LABEL} headline={t('common.zeroFeeDbtGuarantee')} />
  <SettlementWaterfall title={t('panel.agencySettlement.waterfallTitle')} input={waterfallInput} />
  <div className="grid grid-cols-1 gap-3">
    {items.map((row) => {
      assertZeroWorkerFee(0n);
      return (
        <SurfaceCard key={row.quoteId} padding="md">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">{row.bookingTitle}</h3>
            <StatusPill tone={row.latestShiftCloseStatus === 'FINANCE_APPROVED' ? 'success' : 'warn'}>
              {row.latestShiftCloseStatus ?? row.bookingStatus}
            </StatusPill>
          </div>
          <div className="mt-1 text-lg font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(row.estimatedTotalPaise))}</div>
          <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">{row.headcount} × {formatPaiseToInr(toExactBigIntPaise(row.quotedRatePaise))}</p>
          <div className="mt-3">
            <Button variant="secondary" size="md" onClick={() => evaluateGate(row.bookingId)}>{t('panel.agencySettlement.runFraudGate')}</Button>
          </div>
        </SurfaceCard>
      );
    })}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.agencySettlement.title` | Settlement Tracker | సెటిల్‌మెంట్ ట్రాకర్ | निपटान ट्रैकर | தீர்வு கண்காணிப்பு | ಪಾವತಿ ಟ್ರ್ಯಾಕರ್ |
| `panel.agencySettlement.runFraudGate` | Check DBT Eligibility | DBT అర్హత తనిఖీ | DBT पात्रता जांचें | DBT தகுதியைச் சரிபார் | DBT ಅರ್ಹತೆ ಪರಿಶೀಲಿಸಿ |
| `panel.agencySettlement.waterfallTitle` | Settlement Breakdown | సెటిల్‌మెంట్ వివరాలు | निपटान विवरण | தீர்வு விவரம் | ಪಾವತಿ ವಿವರಣೆ |

---

### Panel 17: `agency.settlements.invoices` (`AgencyGstInvoicesPanel`)

- **Manifest & Mount**: `AGENCY` · `agency-settlements` (`src/navigation/manifest.ts:678`). Replace broken `v4HubUnifiedRegistry.ts:218` mapping to `FinanceReportsPanel` (`403` for `AGENCY`).
- **Backend**: `GET /api/v1/commercial/invoices` (`server/waveEApi.ts:629-686`, `AGENCY` allowed & scoped to `org_user_id = principal.userId`) + `POST /api/invoices/draft-pdf` (`server/index.ts:1363-1433`, `AGENCY` allowed, forces `caApproved: false`; needs product-session bridge).
- **Fields**: `id`, `bookingId`, `fyCode`, `invoiceNumber`, `taxablePaise`, `gstPaise`, `totalPaise` (`formatPaiseToInr`), `gstRateBps`, `sacCode`, `issueDate`, `caApproved: false`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="agency-inv-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="agency-inv-heading" className="text-xl font-bold">{t('panel.agencyInvoices.title')}</h2>
  <div className="grid grid-cols-1 gap-3">
    {invoices.map((inv) => (
      <SurfaceCard key={inv.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{inv.invoiceNumber}</span>
          <StatusPill tone="info">SAC {inv.sacCode}</StatusPill>
        </div>
        <div className="mt-1 text-lg font-bold ao-tabular">{formatPaiseToInr(toExactBigIntPaise(inv.totalPaise))}</div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">{inv.fyCode} · {inv.issueDate}</p>
        <Button variant="secondary" size="md" className="mt-3 w-full sm:w-auto" onClick={() => downloadDraftPdf(inv)}>
          {t('panel.buyerGst.downloadDraftPdf')}
        </Button>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.agencyInvoices.title` | Agency Invoices | ఏజెన్సీ ఇన్‌వాయిస్‌లు | एजेंसी चालान | முகமைப் பட்டியல்கள் | ಏಜೆನ್ಸಿ ಇನ್‌ವಾಯ್ಸ್‌ಗಳು |

---

### Panel 18: `agency.standby.callouts` (`AgencyStandbyCalloutPanel`)

- **Manifest & Mount**: `AGENCY` · `agency-standby` (`src/navigation/manifest.ts:706`).
- **Backend & DDL Gap**: `db/migrations/032_v4_08h2_standby_callouts.sql` defines `standby_callout_batches`, `standby_callout_offers`, and `standby_callout_events` (`DDL_PREREQUISITE_API_PENDING` — router not yet implemented). Wire UI against live `GET / POST /api/wave-s/agency/roster-blasts` (`server/waveSApi.ts:540-755`) & `/api/v1/swap-requests` (`server/standbyReplacementApi.ts`) with an explicit `SANDBOX` status banner.
- **Fields**: `id`, `shiftRequestId`, `templateCode`, `status` (`QUEUED_SANDBOX`), `totalRecipients`, `confirmedCount`, `declinedCount`, `liveDispatchEnabled: false`, `recipients[]` (`workerAlias` strictly scrubbed of raw phone/email/PAN, `deliveryStatus`, `responseStatus`, `respondedAt`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="standby-callout-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="standby-callout-heading" className="text-xl font-bold">{t('panel.callouts.title')}</h2>
  <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-brass-border)] bg-[var(--ao-brass-tint)] p-3 text-sm text-[var(--ao-brass)]">
    {t('panel.callouts.sandboxNotice')}
  </div>
  <SurfaceCard padding="md" tone="tonal">
    <form onSubmit={dispatchCallout} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="block text-sm font-medium">
        <span>{t('panel.callouts.templateCode')}</span>
        <input required value={templateCode} onChange={(e) => setTemplateCode(e.target.value)}
          className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <div className="flex items-end">
        <Button type="submit" variant="primary" size="md" className="w-full sm:w-auto">{t('panel.callouts.dispatchBtn')}</Button>
      </div>
    </form>
  </SurfaceCard>
  <div className="grid grid-cols-1 gap-3">
    {blasts.map((b) => (
      <SurfaceCard key={b.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{b.templateCode}</span>
          <StatusPill tone="info">{b.status}</StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
          {b.confirmedCount}/{b.totalRecipients} {t('panel.callouts.confirmed')} · {b.declinedCount} {t('panel.callouts.declined')}
        </p>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.callouts.title` | Rapid Callouts | తక్షణ కాల్‌అవుట్‌లు | त्वरित कॉलआउट | விரைவு அழைப்புகள் | ತ್ವರಿತ ಕರೆಗಳು |
| `panel.callouts.dispatchBtn` | Queue Sandbox Callout | శాండ్‌బాక్స్ కాల్‌అవుట్ క్యూ | सैंडबॉक्स कॉलआउट कतार | சோதனை அழைப்பை வரிசைப்படுத்து | ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್ ಕರೆ ಸರದಿ |
| `panel.callouts.sandboxNotice` | Sandbox queue mode · Live WhatsApp dispatch gated | శాండ్‌బాక్స్ క్యూ మోడ్ · లైవ్ WhatsApp గేటెడ్ | सैंडबॉक्स कतार मोड · लाइव WhatsApp गेटेड | சோதனை வரிசை முறை · நேரடி WhatsApp பூட்டப்பட்டது | ಸ್ಯಾಂಡ್‌ಬಾಕ್ಸ್ ಸರದಿ · ಲೈವ್ WhatsApp ನಿರ್ಬಂಧಿತ |

---

### Panel 19: `agency.jobs.open-bids` (`AgencyBiddingDiscoveryPanel`)

- **Manifest & Mount**: `AGENCY` · `agency-jobs` (`src/navigation/manifest.ts:574`). `FinalSixOpsPanel` is not mounted for `AGENCY`; mount dedicated panel.
- **Backend**: `GET /api/wave-s/marketplace/bidding-discovery` (`server/waveSApi.ts:897-987`), `GET /api/wave-s/marketplace/supply-density` (`server/waveSApi.ts:990-1058`, k>=5 bands, `exactGpsExposed: false`), `POST /api/v1/quotes` (`server/standbyReplacementApi.ts`, mandatory `Idempotency-Key`, server-derived `agencyUserId`).
- **Fields**: `cityCode`, `cityName`, `cityLive`, `featureEnabled`, `pilotTier`, `reason` (`FEATURE_DISABLED` | `CITY_NOT_LIVE` | `null`), `listings[]` (`id`, `slotType`, `title`, `startsAt`, `endsAt`), density `buckets[]` (`zoneCode`, `activeVenueCount`, `band`, `suppressed`), quote inputs (`bookingId`, `quotedRatePaise` via `formatPaiseToInr`, `headcount`, `validUntil`, `notes`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="open-bids-heading" className="space-y-4 text-[var(--ao-ink)]">
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <h2 id="open-bids-heading" className="text-xl font-bold">{t('panel.openBids.title')}</h2>
    <select aria-label={t('panel.openBids.selectCity')} value={cityCode} onChange={(e) => setCityCode(e.target.value)}
      className="min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus">
      <option value="VIZ">VIZ</option><option value="HYD">HYD</option><option value="BLR">BLR</option><option value="MAA">MAA</option>
    </select>
  </div>
  {!discovery.cityLive && (
    <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-3 text-sm text-[var(--ao-warn-fg)]">
      {discovery.cityCode} · {discovery.reason}
    </div>
  )}
  <div className="grid grid-cols-1 gap-3">
    {discovery.listings.map((slot) => (
      <SurfaceCard key={slot.id} padding="md">
        <h3 className="text-base font-semibold">{slot.title}</h3>
        <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">{slot.slotType} · {formatIstTimestamp(slot.startsAt, locale)}</p>
        <Button variant="primary" size="md" className="mt-3 w-full sm:w-auto" onClick={() => openBidModal(slot)}>{t('panel.openBids.submitBid')}</Button>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.openBids.title` | Open Shift Bids | ఓపెన్ షిఫ్ట్ బిడ్‌లు | ओपन शिफ़्ट बोलियां | திறந்த ஷிப்ட் ஏலங்கள் | ತೆರೆದ ಶಿಫ್ಟ್ ಬಿಡ್‌ಗಳು |
| `panel.openBids.submitBid` | Submit Rate Quote | రేటు కొటేషన్ పంపండి | दर कोटेशन जमा करें | கட்டண விலைப்புள்ளி சமர்ப்பி | ದರಪಟ್ಟಿ ಸಲ್ಲಿಸಿ |
| `panel.openBids.selectCity` | Filter by City Hub | నగర హబ్ ద్వారా ఫిల్టర్ | शहर हब से फ़िल्टर करें | நகர மையம் மூலம் வடிகட்டு | ನಗರ ಹಬ್ ಮೂಲಕ ಫಿಲ್ಟರ್ ಮಾಡಿ |

---

### Panel 20: `worker.account.language` (`WorkerLanguagePreferencePanel`)

- **Manifest & Mount**: `WORKER` · `worker-account` (`src/navigation/manifest.ts:845`).
- **Backend & Schema Note**: `GET / PUT /api/v1/onboarding/locale` (`server/waveOApi.ts:1160-1242`, **0 UI callers** anywhere in `src/components/`). Note: `waveOApi.ts:1207` and PG16 `user_locale_preferences` currently enforce `('en', 'te', 'hi')`; add `'ta'` and `'kn'` to the DB check constraint and Zod schema when activating Tamil and Kannada selection.
- **Fields**: `userId`, `locale` (`'en' | 'te' | 'hi' | 'ta' | 'kn'`), `updatedAt` (IST formatted). Controls enforce `>= 44px` (`min-h-11`).
- **Component Skeleton**:
```tsx
<section aria-labelledby="worker-lang-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="worker-lang-heading" className="text-xl font-bold">{t('panel.workerLang.title')}</h2>
  <p className="text-sm text-[var(--ao-muted)] leading-relaxed">{t('panel.workerLang.subtitle')}</p>
  <div role="radiogroup" aria-labelledby="worker-lang-heading" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
    {(['en', 'te', 'hi', 'ta', 'kn'] as const).map((code) => (
      <button key={code} type="button" role="radio" aria-checked={locale === code} onClick={() => selectLocale(code)}
        className={`flex min-h-11 items-center justify-between rounded-[var(--ao-radius-md)] border px-4 py-3 text-left ao-focus ${
          locale === code ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)] font-semibold' : 'border-[var(--ao-border-control)] bg-[var(--ao-surface)]'
        }`}>
        <span>{LOCALE_LABELS[code]}</span>
        <StatusPill tone={locale === code ? 'success' : 'neutral'}>{code.toUpperCase()}</StatusPill>
      </button>
    ))}
  </div>
  {savedAt && <p role="status" className="text-xs text-[var(--ao-muted)]">{t('panel.workerLang.savedAt')}: {formatIstTimestamp(savedAt, locale)}</p>}
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.workerLang.title` | Language Choice | భాష ఎంపిక | भाषा चुनें | மொழித் தேர்வு | ಭಾಷೆಯ ಆಯ್ಕೆ |
| `panel.workerLang.subtitle` | Choose your preferred language for alerts and shift guides. | హెచ్చరికలు మరియు షిఫ్ట్ గైడ్‌ల కోసం మీ భాషను ఎంచుకోండి. | अलर्ट और शिफ़्ट गाइड के लिए अपनी पसंदीदा भाषा चुनें। | அறிவிப்புகள் மற்றும் பணி வழிகாட்டிக்கு உங்கள் மொழியைத் தேர்ந்தெடுக்கவும். | ಎಚ್ಚರಿಕೆಗಳು ಮತ್ತು ಶಿಫ್ಟ್ ಮಾರ್ಗದರ್ಶಿಗಾಗಿ ನಿಮ್ಮ ಭಾಷೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ. |
| `panel.workerLang.savedAt` | Saved | సేవ్ చేయబడింది | सहेजा गया | சேமிக்கப்பட்டது | ಉಳಿಸಲಾಗಿದೆ |

---

### Panel 21: `worker.account.data-copy` (`WorkerDpdpDataCopyPanel`)

- **Manifest & Mount**: `WORKER` · `worker-account` (`src/navigation/manifest.ts:848`). Replace `v4HubUnifiedRegistry.ts:149` binding to `DpdpConsentPanel` (which lacks export-bundle & erasure dry-run controls).
- **Backend**: `GET / POST /api/v1/governance/dpdp-requests` (`server/waveFApi.ts:514-627`), `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`server/waveSApi.ts:1061-1150`), & `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` (`server/waveSApi.ts:1153-1218`).
- **Fields**: `requestId`, `requestKind` (`ACCESS` | `CORRECTION` | `ERASURE` | `GRIEVANCE`), `status`, `legalHold`, `statutoryRetentionUntil`, `manifestSha256` (truncated via `MaskedIdentifierChip`), `collections[]` (`table`, `recordCount`, `scrubbed`), dry-run `verdict`, `dryRunOnly: true`, `automatedErasureEnabled: false`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="dpdp-copy-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="dpdp-copy-heading" className="text-xl font-bold">{t('panel.dpdpCopy.title')}</h2>
  <div className="flex flex-col gap-2 sm:flex-row">
    <Button variant="primary" size="md" onClick={() => createRequest('ACCESS')}>{t('panel.dpdpCopy.requestSummary')}</Button>
    <Button variant="secondary" size="md" onClick={() => createRequest('ERASURE')}>{t('panel.dpdpCopy.requestErasure')}</Button>
  </div>
  <div className="grid grid-cols-1 gap-3">
    {requests.map((req) => (
      <SurfaceCard key={req.id} padding="md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{req.requestKind}</span>
          <StatusPill tone={req.legalHold ? 'warn' : 'info'}>{req.status}</StatusPill>
        </div>
        <p className="mt-1 text-xs text-[var(--ao-muted)] leading-relaxed">{req.reasonNote}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" size="md" onClick={() => fetchExportBundle(req.id)}>{t('panel.dpdpCopy.viewBundle')}</Button>
          <Button variant="ghost" size="md" onClick={() => runErasureDryRun(req.id)}>{t('panel.dpdpCopy.erasureDryRun')}</Button>
        </div>
      </SurfaceCard>
    ))}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.dpdpCopy.title` | My Data Summary | నా డేటా సారాంశం | मेरा डेटा सारांश | எனது தரவு சுருக்கம் | ನನ್ನ ಡೇಟಾ ಸಾರಾಂಶ |
| `panel.dpdpCopy.requestSummary` | Request Data Copy | డేటా కాపీని అభ్యర్థించండి | डेटा कॉपी का अनुरोध करें | தரவு நகலைக் கோருங்கள் | ಡೇಟಾ ಪ್ರತಿಯನ್ನು ವಿನಂತಿಸಿ |
| `panel.dpdpCopy.viewBundle` | Inspect Export Manifest | ఎక్స్‌పోర్ట్ మ్యానిఫెస్ట్ చూడండి | एक्सपोर्ट मेनिफेस्ट देखें | ஏற்றுமதி பட்டியலைப் பார் | ರಫ್ತು ವಿವರ ನೋಡಿ |
| `panel.dpdpCopy.erasureDryRun` | Check Deletion Eligibility | తొలగింపు అర్హత తనిఖీ | विलोपन पात्रता जांचें | நீக்கத் தகுதியைச் சரிபார் | ಅಳಿಸುವ ಅರ್ಹತೆ ಪರಿಶೀಲಿಸಿ |

---

### Panel 22: `worker.earnings.zero-fee` (`WorkerZeroFeeBreakdownPanel`)

- **Manifest & Mount**: `WORKER` · `worker-earnings` (`src/navigation/manifest.ts:774`).
- **Backend**: `GET /api/wave-s/worker/payout-tracker` (`server/waveSApi.ts:432-537`), `GET /api/v1/portals/worker/earnings-summary` (`server/waveKApi.ts:899-936`), `GET /api/v1/trust/payout-status` (`server/waveDApi.ts:690-787`).
- **Fields & BigInt Invariant**: `bankAccountMasked`, `upiHandleMasked`, `grossAmountPaise`, `bonusPaise`, `workerFeePaise: 0` (`assertZeroWorkerFee(BigInt(item.workerFeePaise))`), computed net DBT `formatPaiseToInr(toExactBigIntPaise(item.grossAmountPaise) + toExactBigIntPaise(item.bonusPaise) - assertZeroWorkerFee(BigInt(item.workerFeePaise)))`, `utrMasked`, `status`, `walletBalanceSupported: false`, `liveSettlementEnabled: false`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="zero-fee-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="zero-fee-heading" className="text-xl font-bold">{t('panel.zeroFee.title')}</h2>
  <ZeroFeeTrustShield feeLabel={ZERO_WORKER_FEE_LABEL} headline={t('common.zeroFeeDbtGuarantee')} />
  <div className="grid grid-cols-1 gap-3">
    {payoutItems.map((item) => {
      const fee = assertZeroWorkerFee(toExactBigIntPaise(item.workerFeePaise));
      const net = toExactBigIntPaise(item.grossAmountPaise) + toExactBigIntPaise(item.bonusPaise) - fee;
      return (
        <SurfaceCard key={item.id} padding="md">
          <div className="flex items-center justify-between gap-2">
            <span className="text-lg font-bold ao-tabular">{formatPaiseToInr(net)}</span>
            <StatusPill tone={item.utrMasked ? 'success' : 'info'}>{item.status}</StatusPill>
          </div>
          <p className="mt-1 text-xs text-[var(--ao-muted)] ao-tabular">
            {t('panel.zeroFee.gross')}: {formatPaiseToInr(toExactBigIntPaise(item.grossAmountPaise))} · {t('panel.zeroFee.bonus')}: {formatPaiseToInr(toExactBigIntPaise(item.bonusPaise))} · {t('panel.zeroFee.fee')}: {ZERO_WORKER_FEE_INR}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <MaskedIdentifierChip label={t('panel.zeroFee.bankDbt')} maskedValue={item.bankAccountMasked} />
            {item.utrMasked && <MaskedIdentifierChip label="UTR" maskedValue={item.utrMasked} />}
          </div>
        </SurfaceCard>
      );
    })}
  </div>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.zeroFee.title` | ₹0 Fee Guarantee | ₹0 రుసుము హామీ | ₹0 शुल्क गारंटी | ₹0 கட்டண உத்தரவாதம் | ₹0 ಶುಲ್ಕ ಖಾತರಿ |
| `panel.zeroFee.bankDbt` | Direct Bank DBT | నేరుగా బ్యాంక్ DBT | सीधा बैंक DBT | நேரடி வங்கி DBT | ನೇರ ಬ್ಯಾಂಕ್ DBT |
| `panel.zeroFee.gross` | Shift Gross | షిఫ్ట్ మొత్తం | शिफ़्ट सकल राशि | ஷிப்ட் மொத்த ஊதியம் | ಶಿಫ್ಟ್ ಒಟ್ಟು ಮೊತ್ತ |
| `panel.zeroFee.fee` | Platform Fee | ప్లాట్‌ఫారమ్ రుసుము | प्लेटफ़ॉर्म शुल्क | தளக் கட்டணம் | ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕ |

---

### Panel 23: `worker.shift.captain` (`WorkerCaptainCommsPanel`)

- **Manifest & Mount**: `WORKER` · `worker-shift` (`src/navigation/manifest.ts:743`).
- **Backend**: `GET /api/wave-x/team-leads?bookingId=...` (`server/waveXApi.ts:1233`, masked `workerAlias` only — zero raw phone), `GET/POST /api/wave-x/opt-in` (`server/waveXApi.ts:937`), & `POST /api/chat/messages` (`server/index.ts:2462-2545`, automatic contact-leak DLP redaction).
- **Fields**: `bookingId` (`shiftId`), `workerAlias`, `leadOptIn` boolean, `stipendPaise` & `boosterPaise` (`formatPaiseToInr`), chat message input (`body`), `leakBlocked`, `leakCodes[]`.
- **Component Skeleton**:
```tsx
<section aria-labelledby="worker-captain-heading" className="space-y-4 text-[var(--ao-ink)]">
  <h2 id="worker-captain-heading" className="text-xl font-bold">{t('panel.workerCaptain.title')}</h2>
  <SurfaceCard padding="md">
    <div className="flex items-center justify-between gap-2">
      <span className="font-semibold">{captain ? captain.workerAlias : t('panel.workerCaptain.unassigned')}</span>
      <StatusPill tone="info">{t('panel.workerCaptain.maskedComms')}</StatusPill>
    </div>
    <form onSubmit={sendCaptainMessage} className="mt-3 space-y-3">
      <label className="block text-sm font-medium">
        <span>{t('panel.workerCaptain.messageLabel')}</span>
        <input value={msgBody} onChange={(e) => setMsgBody(e.target.value)} maxLength={300}
          className="mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 ao-focus" />
      </label>
      <Button type="submit" variant="primary" size="md" className="w-full sm:w-auto">{t('panel.workerCaptain.sendBtn')}</Button>
    </form>
  </SurfaceCard>
</section>
```
- **i18n Keys (`en` / `te` / `hi` / `ta` / `kn`)**:

| Key | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|
| `panel.workerCaptain.title` | Team Lead Contact | టీమ్ లీడ్ సంప్రదింపు | टीम लीड संपर्क | குழுத் தலைவர் தொடர்பு | ತಂಡದ ನಾಯಕನ ಸಂಪರ್ಕ |
| `panel.workerCaptain.maskedComms` | Privacy-Safe Relay | గోప్యతా-సురక్షిత రిలే | गोपनीयता-सुरक्षित रिले | தனியுரிமை பாதுகாப்பான செய்தி | ಗೌಪ್ಯತೆ-ಸುರಕ್ಷಿತ ಸಂದೇಶ |
| `panel.workerCaptain.messageLabel` | Message Shift Captain | షిఫ్ట్ కెప్టెన్‌కు సందేశం | शिफ़्ट कैप्टन को संदेश | ஷிப்ட் தலைவருக்குச் செய்தி | ಶಿಫ್ಟ್ ನಾಯಕರಿಗೆ ಸಂದೇಶ |
| `panel.workerCaptain.sendBtn` | Send Message | సందేశం పంపండి | संदेश भेजें | செய்தி அனுப்பு | ಸಂದೇಶ ಕಳುಹಿಸಿ |
