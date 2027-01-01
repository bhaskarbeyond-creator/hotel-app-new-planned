# Arena 3 — Wave C polish take-over: locale drafts, receipt alignment, CI #531

**Date:** 1 January 2027 (UTC). **Branch:** `arena/a8dac8d6-hotel-app-new-planned` (session branch name is fixed by Arena; it is the "own `arena/*` branch" lane — never `main`, never `audit/v4-isolated-slices`).
**Base:** exactly `c1b730d` (`FETCH_HEAD` of `audit/v4-isolated-slices`, verified = `c1b730d`; `src/domain/waveCClient.ts` blob verified = `4e1ee6b35adf261ab21852ce15a8318a440c3813`).
**Head:** `16ab456` — pushed to `origin arena/a8dac8d6-hotel-app-new-planned`.

## 1. Scope discipline (verified)

- Frozen files untouched: `package-lock.json`, `ui-kit/tokens/web.css`, `db/rollback.sql`, `db/migrations/034b_*`, `server/stubGapPackBApi.ts` (Arena 2), plus the whole `db/` and `server/` trees.
- ChatGPT #1's retained work preserved: all 6 executive shells, `WaveCPolishLocale-*`, `wavec-executive.css` base, `LandingPage.tsx`, `e2e/waveCE2e.pg16.spec.ts`, `server/v4LocaleDraftPreserver.ts` (mirrored, not modified).
- Working-tree diff touches only `src/**` and two `scripts/` gate-data files (see §4).

## 2. P1 gap #1 — locale-switch draft loss (`WaveCDestinationRoute.tsx:22–31`) — CLOSED (frontend)

- New `src/domain/waveCLocaleDraftPreserver.ts`: exact browser mirror of `server/v4LocaleDraftPreserver.ts` — same result codes, same PII/secret blocklist (Aadhaar/PAN/OTP/password/UPI/bank/IFSC/JWT/CSRF keys + value patterns), TTL hard-capped at **30 min**, optimistic version + `expectedVersion` CAS, bounded LRU (250), prototype-key fail-closed, integrity digest. In-memory module `Map` only — never `localStorage`/`sessionStorage`/IndexedDB, so nothing survives reload and no credentials can be retained.
- Digest proof: pure-TS SHA-256 is byte-identical to `node:crypto`, and a client snapshot's digest **equals the server preserver's digest for identical input** (`[WC-DRAFT-02]`).
- New `src/components/waveC/waveCDraftBridge.ts` + wiring: `WaveCDestinationRoute` snapshots dirty edits synchronously on locale switch, the remounted `PreferenceControlShell` / `SecureIntakeFormShell` overlays them after (re)load with an honest "restored, ≤30 min, never saved to disk" notice (5 locales), clears on confirmed submit, and `ProductShellView` purges the principal's snapshots on logout. PUBLIC surfaces are fail-closed (no principal → no drafts). `clientSecret` is never exported (double-protected: preserver strips `*secret*` keys).
- **Required regression test:** `src/domain/waveCLocaleDraftPreserver.test.ts` — `[WC-DRAFT-01]` proves `en → te → hi` keeps dirty edits intact (with merge of an additional `te` edit and version 1→2); plus PII strip, TTL/expiry, clear-on-submit/logout/tenant-change, CAS, tamper-integrity, LRU — **9/9 PASS**.

## 3. P1 gap #2 — receipt schema alignment (`waveCBindingsClient.ts`) — CLOSED (client side)

- `receipt` strictObject now accepts the real backend evidence fields without weakening anything: `decisionSha256` (64-char lowercase hex **or literal `UNKNOWN`**, nullable), `presenterEnvelopeSha256`, `digestVerified`, `makerCheckerDistinct`, `intentDigest`, `proposedAt`, `decidedAt`, `decidedAtUtcIso`, `mfaIssuedAt/mfaExpiresAt/mfaConsumedAt`, `mfaStepUpExpiresAtUtcIso` (all optional/nullable, strict UTC ISO-8601 with calendar round-trip — `2027-02-31` rejected). Minimal binding receipts `{id,status,version?}` parse unchanged.
- New `resolveWaveCReceiptDigest()` returns the digest **only when the backend actually sent a valid one**; `UNKNOWN`/absent/malformed → `null` (UI must render an unverified indicator). The client never fabricates, pads or uppercases a hash.
- `LocalPlan` (queue rows) untouched — `server/waveCBatch2Api.queuePaging.test.ts` R7 shape (`intentDigest`/`decidedAt`/MFA timestamps, pending rows null) verified **zero regression** (6/6 new tests in `src/domain/waveCBindingsClient.receipt.test.ts`, run through the real `gm25RequestJson` path with injected `fetchImpl`).
- Honest boundary: the live `wave-c-bindings` routes still emit `{id,status,version?}` receipts; wiring the presenter envelope into those responses is the backend lane's half of the P1.

## 4. CI #531 verification — exact findings and fixes applied

Ran `npm run build`, `node scripts/check-ui-rollout-gates.mjs`, `node scripts/check-wave-c-contracts.mjs`, and the full verify suite on exact base `c1b730d` + this patch.

| Gate | Result |
|---|---|
| `npx tsc --noEmit --singleThreaded` | **EXIT 0** |
| `npm run build` | **EXIT 0** |
| Rollout static gates (dark-mode ban, external fonts, src/ui purity, title, env contract, lockfile SHA-256) | **ALL PASS** |
| Ratchet gate (entry JS / largest lazy / initial CSS / legacy hex / legacy Tailwind / touch targets) | **PASS — all non-increasing** |
| Baseline protection gate | **PASS after fix** (see below) |
| `node scripts/check-wave-c-contracts.mjs` | **PASS after fix** (`css=9156 js=25481`; lazy Wave C JS 31,838 ≤ 32,768; lazy CSS 3,223 ≤ 8,192) |
| `check-ui-rollout-gates.mjs` overall | **Still EXIT 1 — solely the inherited FROZEN PATHS failure** |

**Genuine failures found and fixed (outside `FROZEN_PATHS`):**
1. **Baseline self-contradiction (CI #531 candidate root):** the retained history had raised `scripts/ui-rollout-baseline.json` `bundle.entryJsGzBytes` from **28015 → 28016** vs base `5e29188`, so `check-ui-rollout-gates.mjs` failed `BASELINE PROTECTION` on the base itself — while `check-wave-c-contracts.mjs` pinned the *raised* blob. The two gates could never both pass. **Exact fix:** restored `entryJsGzBytes` to the base value **28015** (non-weakening; the real build is 25,481) and re-pinned the contracts-script blob to the corrected file (`d32ef39…`). Ratchet ceiling got *tighter*, not looser.
2. **Wave C lane class pin:** the 48px tap-target upgrade introduced `min-h-12`/`min-w-12`/`wavec-trust-badge`. Verified all three are genuinely emitted in the built CSS (`min-h-12{min-height:calc(var(--spacing)*12)}` present) and added them to the lane's emitted-class set in `check-wave-c-contracts.mjs` (the lane's documented extension mechanism). `scripts/check-ui-rollout-gates.mjs` itself was **NOT modified** (read-only per mission).

**Remaining failure (documented, NOT fixable in this lane):** `FROZEN PATHS modified relative to 5e29188…` — ~605 committed files under `server/`, `db/`, `docs/`, `.env.example`, `metadata.json` changed by the retained audit-branch history itself (matches the 3-auditor report's "base commit already modifies six frozen paths" conflict, now grown). Resolving it needs an **owner-approved allowlist extension** in `check-ui-rollout-gates.mjs`; several paths are owned by Arena 1 (rollback) and Arena 2 (venue geometry). Zero of these paths are touched by my diff.

## 5. Measured gzip deltas (Node zlib, real `dist/` build)

| Asset | c1b730d candidate | this wave | Δ | Budget (ratchet/ceiling) |
|---|---:|---:|---:|---|
| Initial CSS | 9,144 | **9,156** | +12 | 9,724 ratchet → −568 headroom |
| Entry JS | 25,391 | **25,481** | +90 | 28,015 ratchet → −2,534 headroom |
| Lazy Wave C route JS | 30,651 | **31,838** | +1,187 | 32,768 lane ceiling → −930 |
| Lazy Wave C CSS | 3,158 | **3,223** | +65 | 8,192 lane ceiling |
| Largest lazy chunk | 64,909 | 64,909 | 0 | 124,732 ratchet |

Entry delta (+90 B) is the `draftPrincipal` prop + logout purge hook in `ProductShellView` (purge module is dynamically imported → no entry bloat). Locale copy chunks: +2 keys per language inside the existing `WaveCLocale-*` chunks (e.g. `hi` 10.43 kB gz, unchanged order of magnitude).

## 6. Test counts (all real, local, Node v22.22.3 / tsx)

| Suite | Result |
|---|---|
| Mission battery (v4WcagStaticSourceAudit, v4PrePushGateCheck, v4E2eSuiteManifest, v4StaticSecurityAudit, waveCBatch2Api.queuePaging) + waveC navigation + **2 new suites** | **54/54 PASS** (queue-paging 7/7 unchanged) |
| New `waveCLocaleDraftPreserver.test.ts` | 9/9 (incl. `en→te→hi` regression) |
| New `waveCBindingsClient.receipt.test.ts` | 6/6 |
| Full `npm test` verify lane (15 files) | **345 tests: 342 pass, 0 fail, 3 pre-existing skips, exit 0** |
| `check-wave-c-contracts.mjs` | PASS |
| `check-ui-rollout-gates.mjs` | PASS except inherited FROZEN PATHS (§4) |

**Playwright/Chromium honesty statement:** Playwright CLI 1.66.1 is installed, but **no Chromium binary exists** (`~/.cache/ms-playwright` empty, no system chromium) and the download CDN is outside this sandbox's network allowlist — so the real 375×812/1280×812 + axe + locale-switch e2e run was **NOT executed here**. The 52/52 PG16 e2e evidence therefore remains ChatGPT #1's prior record; the only behavioral deltas it must absorb are: restored-draft notice text, trust badge above WORKER shells, 48px route nav, and draft overlay after locale switches (none active while forms are clean, which is how every existing e2e flow reaches `layout()` — verified by reading each flow).

## 7. Honest 3-auditor re-score (previous wave: 7.1/10)

| Auditor | Score | Verdict |
|---|---:|---|
| UX / enterprise | **7.2/10** | Draft preservation removes a real data-loss class with honest TTL messaging; still generic shells, no authenticated before/after corpus, backend receipt evidence not yet emitted end-to-end. |
| A11y / L10n / mobile | **7.6/10** | 48px route nav + expansion-safe token-only trust badge in 5 scripts, enforced locale parity via `FormCopy`; still no real device / screen-reader / throttled-Android evidence, and browser e2e not re-run in this sandbox. |
| Competitor SWOT / architecture | **7.2/10** | Strict server-mirrored draft contract (digest-identical to server) and fail-closed receipt schema are defensible trust architecture; breadth/liquidity gaps vs Instawork/Deputy unchanged. |
| **Mean** | **≈7.3/10** | Conditional improvement over 7.1 — no fabricated uplift; the two P1s this lane owned are closed with regression tests, the rest of the punch list is untouched by design (other lanes/owner). |

**Prod P0/P1 introduced by this wave: 0/0.** Still-open P1s (owners unchanged): presenter-envelope emission into live receipts (backend lane), venue-geometry persistence (Arena 2), queue scale >100 cursor UX, metric band reconciliation (10–19/20+ vs mandated 10–14/15+ — never reband client-side), frozen-path allowlist decision (owner), CI #531 3/3 green before any production sign-off.
