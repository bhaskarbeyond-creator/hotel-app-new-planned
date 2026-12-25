-- PostgreSQL 16 candidate. Dedicated disposable database only. No grants.
BEGIN;
CREATE SCHEMA trial1221;
REVOKE ALL ON SCHEMA trial1221 FROM PUBLIC;
SET LOCAL search_path = trial1221, pg_catalog;

-- One synthetic operator + property per database. No production identities.
CREATE TABLE sites (
 tenant name PRIMARY KEY CHECK (tenant::text ~ '^trial_[a-z0-9_]{1,40}$'),
 site uuid NOT NULL,
 UNIQUE (tenant,site)
);
CREATE TABLE commands (
 tenant name NOT NULL REFERENCES sites,
 request_id uuid NOT NULL, actor uuid NOT NULL,
 operation text NOT NULL CHECK (length(operation) BETWEEN 1 AND 64),
 fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
 result_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant,request_id)
);
CREATE TABLE bookings (
 tenant name NOT NULL, site uuid NOT NULL, id uuid NOT NULL,
 slot smallint NOT NULL UNIQUE CHECK (slot BETWEEN 1 AND 12),
 starts timestamptz NOT NULL, ends timestamptz NOT NULL,
 CHECK (isfinite(starts) AND isfinite(ends) AND ends>starts),
 seats smallint NOT NULL CHECK (seats BETWEEN 1 AND 500),
 PRIMARY KEY (tenant,id),
 UNIQUE (tenant,id,seats,starts,ends),
 FOREIGN KEY (tenant,site) REFERENCES sites(tenant,site)
);
CREATE TABLE cancellations (
 tenant name NOT NULL, booking uuid NOT NULL, cancelled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant,booking), FOREIGN KEY (tenant,booking) REFERENCES bookings
);
CREATE TABLE roster (
 tenant name NOT NULL REFERENCES sites,
 worker integer NOT NULL CHECK(worker>0),
 PRIMARY KEY (tenant,worker)
);
-- Full-booking shifts only. No standby, replacement or cross-site allocation.
CREATE TABLE assignments (
 tenant name NOT NULL, id uuid NOT NULL, booking uuid NOT NULL, worker integer NOT NULL,
 seat smallint NOT NULL, seats smallint NOT NULL CHECK(seat BETWEEN 1 AND seats),
 starts timestamptz NOT NULL, ends timestamptz NOT NULL,
 PRIMARY KEY (tenant,id), UNIQUE (tenant,booking,seat),
 FOREIGN KEY (tenant,worker) REFERENCES roster,
 FOREIGN KEY (tenant,booking,seats,starts,ends) REFERENCES bookings(tenant,id,seats,starts,ends),
 EXCLUDE USING gist (int8range(worker::bigint,worker::bigint,'[]') WITH &&,
                     tstzrange(starts,ends,'[)') WITH &&)
);
-- SSI tracks both predicate reads. Reject transactions lacking it.
CREATE FUNCTION check_booking_open() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,trial1221 AS $$
BEGIN
 IF current_setting('transaction_isolation') <> 'serializable' THEN
   RAISE EXCEPTION 'Serializable transaction required';
 END IF;
 IF TG_TABLE_NAME = 'cancellations' THEN
   IF EXISTS(SELECT FROM assignments WHERE tenant=NEW.tenant AND booking=NEW.booking) THEN
     RAISE EXCEPTION 'Already assigned';
   END IF;
   IF EXISTS(SELECT FROM applications WHERE tenant=NEW.tenant AND booking=NEW.booking AND kind='EARN') THEN RAISE EXCEPTION 'Prior earning requires review'; END IF;
 ELSE
   IF EXISTS(SELECT FROM cancellations WHERE tenant=NEW.tenant AND booking=NEW.booking) THEN
     RAISE EXCEPTION 'Cancelled';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_assignment BEFORE INSERT ON assignments FOR EACH ROW EXECUTE FUNCTION check_booking_open();
CREATE TRIGGER guard_cancellation BEFORE INSERT ON cancellations FOR EACH ROW EXECUTE FUNCTION check_booking_open();
-- Append-only chain. A child requires the exact predecessor, with strict time order.
CREATE TABLE attendance (
 tenant name NOT NULL, assignment uuid NOT NULL,
 step smallint NOT NULL CHECK(step BETWEEN 1 AND 3),
 previous_step smallint GENERATED ALWAYS AS (CASE WHEN step>1 THEN step-1 END) STORED,
 previous_time timestamptz, at_time timestamptz NOT NULL CHECK(isfinite(at_time)),
 actor uuid NOT NULL,
 CHECK ((step=1 AND previous_time IS NULL) OR
        (step>1 AND previous_time IS NOT NULL AND at_time>previous_time)),
 PRIMARY KEY (tenant,assignment,step),
 UNIQUE (tenant,assignment,step,at_time),
 FOREIGN KEY (tenant,assignment) REFERENCES assignments,
 FOREIGN KEY (tenant,assignment,previous_step,previous_time)
 REFERENCES attendance(tenant,assignment,step,at_time)
);
-- Fictional own-service advances only. One advance per booking.
CREATE TABLE advances (
 tenant name NOT NULL, booking uuid NOT NULL,
 mock_ref uuid NOT NULL,
 paise bigint NOT NULL CHECK(paise BETWEEN 1 AND 1000000000),
 PRIMARY KEY (tenant,booking), UNIQUE(tenant,mock_ref),
 UNIQUE (tenant,booking,paise),
 FOREIGN KEY (tenant,booking) REFERENCES bookings
);
-- No mutable balance or SUM race. Each consumer references the exact previous
-- cumulative value. Two concurrent consumers at the same position conflict.
CREATE TABLE applications (
 tenant name NOT NULL, booking uuid NOT NULL, line integer NOT NULL CHECK(line>0),
 previous_line integer GENERATED ALWAYS AS (CASE WHEN line>1 THEN line-1 END) STORED,
 original bigint NOT NULL,
 used_before bigint NOT NULL CHECK(used_before BETWEEN 0 AND 1000000000),
 paise bigint NOT NULL CHECK(paise BETWEEN 1 AND 1000000000),
 used_after bigint GENERATED ALWAYS AS (used_before+paise) STORED,
 kind text NOT NULL CHECK(kind IN ('REFUND','EARN')),
 evidence uuid NOT NULL,
 CHECK ((line=1 AND used_before=0) OR (line>1 AND used_before>0)),
 CHECK (used_before+paise<=original),
 PRIMARY KEY(tenant,booking,line), UNIQUE(tenant,evidence),
 UNIQUE(tenant,booking,line,used_after),
 FOREIGN KEY(tenant,booking,original) REFERENCES advances(tenant,booking,paise),
 FOREIGN KEY(tenant,booking,previous_line,used_before)
 REFERENCES applications(tenant,booking,line,used_after)
);
CREATE TRIGGER guard_advance BEFORE INSERT ON advances FOR EACH ROW EXECUTE FUNCTION check_booking_open();
CREATE TRIGGER guard_earn BEFORE INSERT ON applications FOR EACH ROW WHEN (NEW.kind='EARN') EXECUTE FUNCTION check_booking_open();
-- One immutable row yields both sides. Direction is implicit. No settlement.
CREATE VIEW pairs WITH (security_invoker=true) AS
 SELECT tenant, booking, 0 AS line, 'MOCK_CASH'::text AS debit,
 'UNEARNED'::text AS credit, paise FROM advances
 UNION ALL
 SELECT tenant, booking, line, 'UNEARNED',
 CASE WHEN kind='REFUND' THEN 'MOCK_CASH' ELSE 'SERVICE' END,paise FROM applications;
CREATE FUNCTION deny_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Append-only rehearsal';
END;
$$;
DO $block$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['sites','commands','bookings','cancellations','roster',
                            'assignments','attendance','advances','applications'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY tenant_only ON %I USING (tenant=current_user) WITH CHECK (tenant=current_user)',t);
   EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION deny_change()',t);
 END LOOP;
END;
$block$;
COMMIT;
