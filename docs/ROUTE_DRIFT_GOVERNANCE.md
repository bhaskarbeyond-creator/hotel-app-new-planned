# AtithiOps V4 — Wave C Route-Contract Drift Governance

## 1. Purpose
Prevent client navigation manifests, Express runtime mounts (`server/index.ts`), and `openapi.product.v1.yaml` from silently diverging across **`ADMIN`**, **`BUYER`**, **`AGENCY`**, and **`WORKER`** surfaces.

## 2. Severity Matrix
| Drift Code | Severity | Meaning & CI Policy |
|---|---|---|
| `UNMOUNTED_OPENAPI_PATH` | **P0** | Documented in OpenAPI without a mounted server handler — **Blocks Merge** |
| `FAKE_WIRED_WITHOUT_ROUTE` | **P0** | UI manifest claims `WIRED` while server lacks the `(method, path)` — **Blocks Merge** |
| `DUPLICATE_ROUTE_KEY` | **P0** | Duplicate `(method, path)` registration in server or OpenAPI — **Blocks Merge** |
| `UNDOCUMENTED_SERVER_ROUTE` | **P1** | Server mounts a non-exempt path absent from OpenAPI — **Blocks Release** |
| `METHOD_MISMATCH` | **P1** | Same path mounted with mismatching HTTP verb across sources — **Blocks Release** |
| `LEGACY_UNALIASED_PREFIX` | **P2** | Route starts with `/api/` without `/api/v1/` versioned prefix — **Track & Alias** |

## 3. Documented Exemptions
Infrastructure probes and static browser endpoints (`/health`, `/healthz`, `/readyz`, `/favicon.ico`) may be exempted ONLY with an explicit non-empty `reason` string. Business endpoints across the 4 product roles must never be placed on the exemption list.

## 4. CI Wiring Checklist
1. Extract `(method, path, roles)` tuples from `src/navigation/manifest.ts`, `server/index.ts`, and `openapi.product.v1.yaml`.
2. Execute `checkWaveCRouteDrift(...)` cleanly in CI; fail the pipeline immediately on any `p0Count > 0` or `p1Count > 0`.
3. Archive `reportDigestSha256` per build so OpenAPI contract reviewers verify zero unreviewed route additions.
