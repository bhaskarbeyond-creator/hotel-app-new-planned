-- Run after seed as disposable cluster admin. Test privileges roll back.
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL search_path=trial1221,pg_catalog;
CREATE ROLE trial_alpha NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE trial_beta NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA trial1221 TO trial_alpha, trial_beta;
GRANT SELECT,INSERT ON ALL TABLES IN SCHEMA trial1221 TO trial_alpha,trial_beta;
GRANT UPDATE ON advances TO trial_alpha;
SET LOCAL ROLE trial_beta;
DO $$
BEGIN
 IF EXISTS(SELECT FROM pairs) OR EXISTS(SELECT FROM bookings) THEN RAISE EXCEPTION 'Tenant leak'; END IF;
 BEGIN
 INSERT INTO roster VALUES('trial_alpha',10);
 RAISE EXCEPTION 'Foreign insert accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END;
$$;
SET LOCAL ROLE trial_alpha;
DO $$
BEGIN
 IF (SELECT count(*) FROM pairs)<>2 THEN RAISE EXCEPTION 'Missing seed'; END IF;
 BEGIN
 UPDATE advances SET paise=10000;
 RAISE EXCEPTION 'Mutable';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Append-only rehearsal' THEN RAISE; END IF;
 END;
 BEGIN
 INSERT INTO applications (tenant,booking,line,original,used_before,paise,kind,evidence)
 SELECT tenant,booking,2,paise,4000,6001,'EARN',gen_random_uuid() FROM advances;
 RAISE EXCEPTION 'Overdraw';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
 INSERT INTO applications (tenant,booking,line,original,used_before,paise,kind,evidence)
 SELECT tenant,booking,2,paise,3999,6000,'EARN',gen_random_uuid() FROM advances;
 RAISE EXCEPTION 'Broken chain';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
 INSERT INTO assignments SELECT tenant,gen_random_uuid(),booking,2,seat,seats,starts,ends FROM assignments;
 RAISE EXCEPTION 'Overbook';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 INSERT INTO applications (tenant,booking,line,original,used_before,paise,kind,evidence)
 SELECT tenant,booking,2,paise,4000,6000,'EARN',gen_random_uuid() FROM advances;
 BEGIN
 INSERT INTO cancellations(tenant,booking) SELECT tenant,id FROM bookings;
 RAISE EXCEPTION 'Cancellation after assignment';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Already assigned' THEN RAISE; END IF;
 END;
 INSERT INTO bookings SELECT tenant,site,gen_random_uuid(),2,starts,ends,seats FROM bookings WHERE slot=1;
 INSERT INTO cancellations(tenant,booking) SELECT tenant,id FROM bookings WHERE slot=2;
 BEGIN
 INSERT INTO assignments SELECT tenant,gen_random_uuid(),id,2,1,seats,starts,ends FROM bookings WHERE slot=2;
 RAISE EXCEPTION 'Assigned cancelled slot';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Cancelled' THEN RAISE; END IF;
 END;
 BEGIN
 INSERT INTO advances SELECT tenant,id,gen_random_uuid(),1000 FROM bookings WHERE slot=2;
 RAISE EXCEPTION 'Funded cancelled slot';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Cancelled' THEN RAISE; END IF;
 END;
 IF (SELECT sum(paise) FROM pairs WHERE debit='UNEARNED')<>10000 THEN RAISE EXCEPTION 'Balance mismatch'; END IF;
END;
$$;
ROLLBACK;
