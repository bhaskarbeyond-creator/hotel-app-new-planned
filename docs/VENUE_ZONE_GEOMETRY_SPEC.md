# AtithiOps V4 — Venue Floor & Zone Geometry Specification

GeoJSON Polygon & staffing capacity validation contract designed to replace stub venue map payloads in `stubGapPackBApi` with deterministic, tamper-evident PostgreSQL 16-ready geometry validation (`server/v4VenueGeometryValidator.ts`).

---

## 1. Coordinate System & India Corridor Bounds

- **Format:** Standard GeoJSON `Polygon` with `[longitude, latitude]` coordinate tuples (`coordinates[0]` outer ring).
- **Default India Corridor Bounds:**
  - Latitude: `6.0° N` to `38.0° N`
  - Longitude: `68.0° E` to `98.0° E`
  - (Explicit `boundsOverride` supported strictly for isolated synthetic testing.)
- **Finite Numbers Only:** Any `NaN`, `Infinity`, or non-numeric coordinate fails immediately.

---

## 2. Polygon Topology & Area Invariants

Every zone outer ring MUST satisfy:
1. **Closed Ring:** Minimum `4` coordinate entries where `ring[0]` equals `ring[last]` within `1e-12`.
2. **Minimum Vertices:** At least `3` distinct vertices (duplicate vertices rejected).
3. **Simple Ring (No Self-Intersection):** Non-adjacent edges must not intersect, cross, or overlap collinearly (blocks bowtie and figure-8 geometries).
4. **Positive Shoelace Area:** Signed shoelace area `> 1e-12` (rejects degenerate zero-area/collinear polygons); validator reports approximate floor footprint in `m²` (`approxAreaSqMeters`) and polygon centroid (`lng`, `lat`).
5. **Pairwise Non-Overlap:** Distinct active zones on the same floor may share a boundary wall edge without failing, but strictly intersecting interiors trigger `OVERLAPPING_ZONE_GEOMETRY`.

---

## 3. Zone Capacity, Geofence & Role Governance

| Field | Rule |
| :--- | :--- |
| `actorRole` | Only `ADMIN` or `BUYER` (from the 4-role model `ADMIN \| BUYER \| AGENCY \| WORKER`) may author/validate venue geometry |
| `zoneId` | Non-empty unique string per floor; forbids `|` and ASCII control chars |
| `zoneType` | `BANQUET_HALL \| KITCHEN_PASS \| RECEPTION \| LAWN \| LOADING_BAY \| SERVICE_CORRIDOR` |
| `isActive` | Strict boolean (`typeof isActive === 'boolean'`) |
| `capacity` | Integers `0 <= minStaff <= maxStaff <= 5000` with `maxStaff >= 1`; optional integer `maxGuests >= 0` |
| `geofenceRadiusMeters` | Finite number within `[5, 2000]` meters |
| `updatedAtUtc` | Strict calendar-validated UTC ISO-8601 timestamp |

---

## 4. `stubGapPackBApi` Integration Hook

1. Pass incoming `PUT /api/v1/venues/:venueId/floors/:floorId/zones` request body to `validateVenueGeometry()`.
2. Reject `422 Unprocessable Entity` with structured `violations[]` whenever `result.valid === false`.
3. Persist `validatedZones[]` alongside `result.summarySha256` inside the `tenant_id`-scoped `FORCE RLS` PostgreSQL 16 venue table.
