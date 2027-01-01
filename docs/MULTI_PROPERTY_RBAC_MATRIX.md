# AtithiOps V4 — Multi-Property Hotel Group RBAC Matrix

Tenant-isolated authorization matrix for multi-property hospitality chains operating multiple banquet halls, kitchens, and lawns under a single `tenant_id` (`server/v4MultiPropertyRbacMatrix.ts`).

---

## 1. Strict 4-Role & Action Matrix

Only `ADMIN`, `BUYER`, `AGENCY`, and `WORKER` exist in AtithiOps V4.

| Action | Allowed Roles | Sensitive (Maker != Checker) | Scope Rule |
| :--- | :--- | :--- | :--- |
| `PROPERTY_SHIFT_CREATE` | `ADMIN`, `BUYER` | No | Assigned property or group `ADMIN` delegation |
| `PROPERTY_SHIFT_ROSTER_VIEW` | `ADMIN`, `BUYER`, `AGENCY`, `WORKER` | No | Assigned property or group `ADMIN` delegation |
| `AGENCY_WORKER_ASSIGN` | `ADMIN`, `AGENCY` | No | Assigned property or group `ADMIN` delegation |
| `WORKER_ATTENDANCE_CHECKIN` | `ADMIN`, `BUYER`, `WORKER` | No | Assigned property or group `ADMIN` delegation |
| `BUYER_INVOICE_APPROVE` | `ADMIN`, `BUYER` | **Yes** | Assigned property or group `ADMIN` delegation |
| `VENUE_GEOMETRY_PUBLISH` | `ADMIN`, `BUYER` | **Yes** | Assigned property or group `ADMIN` delegation |
| `AGENCY_PAYOUT_RELEASE` | `ADMIN` | **Yes** | Assigned property or group `ADMIN` delegation |
| `GROUP_DELEGATION_GRANT` | `ADMIN` | **Yes** | Assigned property or group `ADMIN` delegation |
| `DSAR_ERASURE_EXECUTE` | `ADMIN` | **Yes** | Assigned property or group `ADMIN` delegation |

---

## 2. Delegation & Tenant Safety Invariants

1. **Unconditional Tenant Fence:** `principal.tenantId === resource.tenantId` is checked on every evaluation. Even `ADMIN` with `groupAdminDelegated: true` is denied `CROSS_TENANT_ACCESS_DENIED` across tenants.
2. **No Cross-Property Leakage for Non-ADMIN:** `BUYER`, `AGENCY`, and `WORKER` principals are strictly confined to `assignedPropertyIds`. Spoofing `groupAdminDelegated: true` on non-`ADMIN` roles triggers `NON_ADMIN_GROUP_DELEGATION_FORBIDDEN`.
3. **Active Membership & Expiry:** `SUSPENDED` or `REVOKED` memberships and grants with `nowUtc >= grantExpiresAtUtc` are denied immediately.
4. **Dual Control on Sensitive Actions:** Sensitive financial, delegation, geometry, and erasure actions require a valid distinct `makerId` (`makerId.toLowerCase() !== actorId.toLowerCase()`).

---

## 3. PostgreSQL 16 `FORCE RLS` Boundary Notes

- Application middleware MUST still bind both `SET LOCAL app.tenant_id` AND `property_id` filters before executing queries against PostgreSQL 16 tables protected by `FORCE ROW LEVEL SECURITY`.
- Every evaluation emits a deterministic length-prefixed JSON-canonical `receiptSha256` suitable for immutable audit logs (`|` and control characters forbidden in hash-input IDs).
