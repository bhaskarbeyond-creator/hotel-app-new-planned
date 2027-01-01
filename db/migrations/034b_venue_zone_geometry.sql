-- AtithiOps venue zone polygon geometry (034b)
-- Double-apply idempotent. Additive only: one nullable column, one CHECK constraint, one comment.
--
-- Schema: atithi_product_v1.venue_geofence_configs (014, extended by 027/029/033v).
--
-- Column `geometry_geojson` stores the validated zone polygon as a GeoJSON-style object:
--   { "floorId": string, "zoneType": string, "capacity": {...}, "polygon": { "type": "Polygon", "coordinates": [...] } }
-- NULL means "no geometry supplied". Legacy radius-only rows stay NULL and are never fabricated.
--
-- Invariants:
--   - Every write is validated in the application layer by server/v4VenueGeometryValidator.ts
--     (closed rings, no bowtie/self-intersection, no zero-area ring, duplicate zone IDs and
--     overlaps rejected across the venue, capacity bounds, authoring roles ADMIN/BUYER only).
--   - Default coordinate bounds are India (lat 6..38, lng 68..98). The DB only checks the shape
--     (JSON object) and a size ceiling; it does NOT re-run geometry validation.
--   - No new grant, policy, or trigger. The column inherits the table's existing RLS and
--     app_runtime SELECT/INSERT/UPDATE privileges, so no RLS is weakened.
--   - Size ceiling 32 KiB keeps one venue zone from storing unbounded client-supplied JSON.
--
-- Zero destructive DDL: no DROP, no rewrite, no default on existing rows.

ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS geometry_geojson JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_venue_geometry_geojson_object'
      AND conrelid = 'atithi_product_v1.venue_geofence_configs'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.venue_geofence_configs
      ADD CONSTRAINT chk_venue_geometry_geojson_object
      CHECK (
        geometry_geojson IS NULL
        OR (
          jsonb_typeof(geometry_geojson) = 'object'
          AND octet_length(geometry_geojson::text) <= 32768
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN atithi_product_v1.venue_geofence_configs.geometry_geojson IS
  'Validated venue zone polygon (034b). NULL = no geometry supplied. App-layer validator: server/v4VenueGeometryValidator.ts. Default bounds India lat 6..38, lng 68..98.';
