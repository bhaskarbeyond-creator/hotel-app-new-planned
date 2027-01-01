# AtithiOps V4 — Canary Auto-Rollback Thresholds & Playbook

## 1. Baseline vs. Canary SLO Gates
`v4CanaryAutoRollbackEvaluator.ts` evaluates every canary rollout window fail-closed using fixed defaults unless tightened per deployment:

| Metric | Default Gate | Verdict on Breach | Trigger Code |
|---|---|---|---|
| `sampleSize` | `>= 200` (baseline & canary) | `HOLD` (unless critical breach) | `INSUFFICIENT_SAMPLE_SIZE` |
| `dbPoolExhaustionCount` | `== 0` | Immediate `AUTO_ROLLBACK` | `DB_POOL_EXHAUSTION_BREACH` |
| `errorRateBps` | `<= 100` bps (`1.00%`) & `<= baseline + 50` bps | Immediate `AUTO_ROLLBACK` | `ERROR_RATE_SLO_BREACH` |
| `http5xxCount` | `<= 25` | Immediate `AUTO_ROLLBACK` | `HTTP_5XX_BURST_BREACH` |
| `p95LatencyMs` | `<= 800` ms & `<= 1.50x` baseline | Immediate `AUTO_ROLLBACK` | `P95_LATENCY_SLO_BREACH` |
| `p99LatencyMs` | `<= 1500` ms & `<= 1.75x` baseline | Immediate `AUTO_ROLLBACK` | `P99_LATENCY_SLO_BREACH` |
| `auth401SpikeRatio` | `< 2.5x` baseline | Immediate `AUTO_ROLLBACK` | `AUTH_401_SPIKE_BREACH` |

## 2. Rollback & Promotion Governance
- **`AUTO_ROLLBACK`:** Weighted traffic must shift back to `100%` baseline immediately; emit alert to on-call with `decisionReceiptSha256`. Never re-attempt the same `releaseSha` without a hotfix commit.
- **`HOLD`:** Continue collecting telemetry up to `minSampleSize` or wait for dual-control approval.
- **`PROMOTE`:** Permitted **only** when zero SLO breaches exist, sample sizes pass, and an `ADMIN` operator presents verified MFA (`mfaVerified === true`) with distinct `makerUserId !== checkerUserId` (case-normalized). Automated `SYSTEM`/`OPERATOR` promotions are rejected.

## 3. Production APM Integration Gates
1. Source telemetry snapshots exclusively from server-side Cloud Monitoring / Prometheus histograms using consistent `[t-10m, t]` windows.
2. Verify PgBouncer / PG16 `dbPoolExhaustionCount` alerts connect to the canary controller before progressive traffic shifts above `5%`.
3. Archive `decisionReceiptSha256` per canary step for deployment auditability.
