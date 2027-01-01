# AtithiOps V4 — Wave C Canary Feature-Flag Rollout Playbook (`0% -> 5% -> 25% -> 100%`)

Operational guide for staging UI polishing, Wave C surface upgrades, and product capabilities safely using `server/v4FeatureFlagRolloutGuard.ts` alongside Wave U's maker-checker `/api/wave-u/admin/feature-flags/{propose,decide}` control plane.

---

## 1. Non-Negotiable Rollout Invariants

- **Strict 4-Role Governance**: Eligibility rules only accept `ADMIN | BUYER | AGENCY | WORKER` (and `PUBLIC` surface where unauthenticated). Any reference to `SYSTEM` or `OPERATOR` fails closed with `FORBIDDEN_ROLE`.
- **Mandatory Expiration TTL**: Every canary flag requires an explicit UTC `expiresAtIso` (default max `+14 days` for UI experiments). Expired flags fail closed (`FLAG_EXPIRED`) without emergency edits.
- **Deterministic Cohort Monotonicity**: `computeRolloutBucket` hashes `"${flagKey}:${salt}:${tenantOrSubject}"` via FIPS-180-4 **SHA-256** into bucket `0..99`. Subjects active at `5%` stay deterministically active at `25%` and `100%` (zero flickering).
- **Emergency Kill-Switch Override**: `globalKillSwitch: true` (or `emergencyKilledFlags`) immediately overrides allowlists, canary tenants, and `100%` stages (`GLOBAL_KILL_SWITCH_ACTIVE`).

---

## 2. Staged Rollout Progression

| Stage | Percent (`rolloutPercent`) | Minimum Soak Window | Exit Criteria Before Promoting |
|---|---|---|---|
| **Stage 0 — Canary Tenants Only** | `0%` + `canaryTenants` | `30 min` (`15:01..15:31 IST`) | Synthetic Playwright + manual Light-Mode check at `390x844` & `1440x900`, `0` console errors, `0` P0 SLO alerts |
| **Stage 1 — Early Traffic** | `5%` | `2 hours` | API `p95 <= 250ms`, `5xx <= 0.5%` (`v4SloAndAlertThresholds`), zero accessibility or `TE/HI` clipping regressions |
| **Stage 2 — Broad Pilot** | `25%` | `24 hours` | PG16 pool `< 70%`, zero webhook DLQ growth, zero `workerFeePaise > 0n`, zero maker-checker mismatches |
| **Stage 3 — General Availability** | `100%` | `72 hours` -> code cleanup | Remove stale flag branch cleanly before `expiresAtIso`; never leave permanent dead toggles |

---

## 3. Instant Rollback Triggers (Any Single Trigger -> Immediate `0%` / Kill-Switch)

1. **`P0` Worker Zero-Fee or RLS Alert**: Any signal of `workerFeePaise > 0n`, cross-tenant leak, or `P0_PAGE` in `v4SloAndAlertThresholds`.
2. **Error / Latency Breach**: 5xx rate `> 0.5%` for `>= 2 min` OR `p99 > 800ms` across rollout cohort.
3. **Attendance / Settlement Drift**: Failed QR check-in offline queue syncs (`>= 2%`) or payout reconciliation mismatch.
4. **UI / A11y Regression**: Broken mobile layout (`390x844`), dark-mode token leakage (`dark:`), or unlabeled controls blocking screen readers.

### Instant Rollback Procedure

```bash
# 1. Flip global or per-flag kill-switch immediately in dual-control Wave U admin flow:
#    POST /api/wave-u/admin/feature-flags/propose   { "flag_key": "<flag>", "desired_enabled": false, "reason": "SLO breach rollback" }
#    POST /api/wave-u/admin/feature-flags/:id/decide { "decision": "APPROVE", "reason": "Peer admin confirm" }
# 2. If global halt required during P0 incident, set globalKillSwitch = true / MAINTENANCE_MODE=true.
# 3. Verify decision reason transitions to GLOBAL_KILL_SWITCH_ACTIVE / FLAG_KILL_SWITCH_ACTIVE.
```
