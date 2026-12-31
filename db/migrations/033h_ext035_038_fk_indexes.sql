-- Post-slice migration: apply after 035 through 038 have been applied.
-- Only create a child-side btree index when no valid, ready, nonpartial
-- existing btree index has all FK columns as its leading columns.
BEGIN;
DO $$
DECLARE fk record;
BEGIN
  FOR fk IN
    SELECT c.oid, c.conname, c.conrelid, c.conkey, n.nspname, t.relname,
           (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
            FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum) AS cols
    FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE c.contype='f' AND n.nspname='atithi_product_v1'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid
        JOIN pg_am am ON am.oid=ic.relam
        WHERE i.indrelid=c.conrelid AND i.indisvalid AND i.indisready
          AND i.indpred IS NULL AND am.amname='btree'
          AND i.indnkeyatts >= cardinality(c.conkey)
          AND (SELECT array_agg(k.attnum ORDER BY k.attnum)
               FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ord)
               WHERE k.ord<=cardinality(c.conkey))
            = (SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) k)
      )
    ORDER BY n.nspname,t.relname,c.conname
  LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I.%I (%s)',
      'idx_v4_fk_' || md5(fk.relname || ':' || fk.cols),
      fk.nspname,fk.relname,fk.cols);
  END LOOP;
END $$;

-- Applied again after CI creates app_runtime. Restrict direct EXECUTE to
-- known session/trigger functions, never grant blanket function execution.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_session_user_role(uuid,uuid) TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_cookie_session_role_match() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_standby_callout_event_transition() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.ext038_guard_proposal_insert() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.ext038_guard_decision_insert() TO app_runtime;
  END IF;
END $$;
COMMIT;
