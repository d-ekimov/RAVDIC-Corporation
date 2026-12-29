-- Isolated durable cloud-job lifecycle. Pure synthetic, zero-cost tasks only.
-- No remote PC execution, shell, actual model call, or financial reservation.
BEGIN;
CREATE SCHEMA ravdic_evoai_jobs_private;
REVOKE ALL ON SCHEMA ravdic_evoai_jobs_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_jobs_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_jobs_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_jobs_private.consents(
 subject_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,owner text NOT NULL CHECK(owner IN('robot','waifu')),
 allowed boolean NOT NULL DEFAULT false,background_allowed boolean NOT NULL DEFAULT false,
 fixture_budget_minor bigint NOT NULL DEFAULT 0 CHECK(fixture_budget_minor=0),
 PRIMARY KEY(subject_id,owner)
);
CREATE TABLE ravdic_evoai_jobs_private.jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 owner text NOT NULL CHECK(owner IN('robot','waifu')),kind text NOT NULL CHECK(kind IN('research','report','reminder','event')),
 idem_hash bytea NOT NULL CHECK(octet_length(idem_hash)=32),request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 payload jsonb NOT NULL,background boolean NOT NULL,priority smallint NOT NULL CHECK(priority BETWEEN 0 AND 5),
 state text NOT NULL CHECK(state IN('queued','running','completed','failed','cancelled','paused')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 3),
 retry_safe boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT statement_timestamp(),not_before timestamptz NOT NULL,
 worker_id text,lease_hash bytea,lease_until timestamptz,cancel_requested boolean NOT NULL DEFAULT false,result jsonb,
 UNIQUE(subject_id,owner,idem_hash),
 CHECK((state='running')=(worker_id IS NOT NULL AND lease_hash IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(lease_hash IS NULL OR octet_length(lease_hash)=32)
);
ALTER TABLE ravdic_evoai_jobs_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_jobs_private.consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_jobs_private.jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_jobs_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_evoai_jobs_private.allowed(p_subject uuid,p_owner text,p_background boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_jobs_private.control cfg JOIN ravdic_evoai_jobs_private.consents c ON c.subject_id=p_subject AND c.owner=p_owner
 WHERE cfg.singleton AND cfg.mode='fixture' AND c.allowed AND(NOT p_background OR c.background_allowed) AND c.fixture_budget_minor=0
 AND public.ravdic_user_has_product_access(p_subject,'evoai') IS TRUE);
$f$;
CREATE FUNCTION ravdic_evoai_jobs_private.fixture_payload(p jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' THEN false
 ELSE (p?'fixture' AND(SELECT count(*) FROM jsonb_object_keys(p))=1 AND jsonb_typeof(p->'fixture')='string' AND p->>'fixture'~'^synthetic-[A-Za-z0-9_-]{1,64}$') IS TRUE END;
$f$;
CREATE FUNCTION ravdic_evoai_jobs_private.submit_fixture(p_access text,p_key text,p_owner text,p_kind text,p_payload jsonb,p_background boolean,p_priority integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;j ravdic_evoai_jobs_private.jobs%ROWTYPE;k bytea;fp bytea;BEGIN
 IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_jobs_private.control WHERE singleton AND mode='fixture') THEN RETURN jsonb_build_object('status',503);END IF;
 IF coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR coalesce(p_owner,'') NOT IN('robot','waifu') OR coalesce(p_kind,'') NOT IN('research','report','reminder','event')
 OR p_background IS NULL OR p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 5 OR NOT ravdic_evoai_jobs_private.fixture_payload(p_payload) THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_jobs_private.allowed(x.subject_id,p_owner,p_background) THEN RETURN jsonb_build_object('status',403);END IF;
 k:=sha256(convert_to(p_key,'UTF8'));fp:=sha256(convert_to(jsonb_build_object('kind',p_kind,'owner',p_owner,'payload',p_payload,'background',p_background,'priority',p_priority)::text,'UTF8'));
 SELECT * INTO j FROM ravdic_evoai_jobs_private.jobs q WHERE q.subject_id=x.subject_id AND q.owner=p_owner AND q.idem_hash=k;
 IF FOUND THEN IF j.request_hash<>fp THEN RETURN jsonb_build_object('status',409);END IF;RETURN jsonb_build_object('status',200,'id',j.id,'state',j.state);END IF;
 IF (SELECT count(*) FROM ravdic_evoai_jobs_private.jobs q WHERE q.subject_id=x.subject_id AND q.state IN('queued','running','paused'))>=25 THEN RETURN jsonb_build_object('status',429);END IF;
 INSERT INTO ravdic_evoai_jobs_private.jobs(subject_id,owner,kind,idem_hash,request_hash,payload,background,priority,state,not_before)
 VALUES(x.subject_id,p_owner,p_kind,k,fp,p_payload,p_background,p_priority,'queued',statement_timestamp()) RETURNING * INTO j;
 RETURN jsonb_build_object('status',200,'id',j.id,'state',j.state);
END $f$;
-- Private worker callable only after an eventual separate runtime role/security review.
CREATE FUNCTION ravdic_evoai_jobs_private.claim_fixture(p_worker text,p_lease_hash bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE j ravdic_evoai_jobs_private.jobs%ROWTYPE;BEGIN
 IF coalesce(p_worker,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR octet_length(p_lease_hash) IS DISTINCT FROM 32 THEN RETURN NULL;END IF;
 SELECT * INTO j FROM ravdic_evoai_jobs_private.jobs q WHERE q.state='queued' AND NOT q.cancel_requested AND q.attempts<q.max_attempts AND q.not_before<=statement_timestamp()
 AND ravdic_evoai_jobs_private.allowed(q.subject_id,q.owner,q.background) ORDER BY q.priority DESC,q.created_at,q.id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE ravdic_evoai_jobs_private.jobs q SET state='running',attempts=q.attempts+1,worker_id=p_worker,lease_hash=p_lease_hash,lease_until=statement_timestamp()+interval '30 seconds' WHERE q.id=j.id RETURNING * INTO j;
 RETURN jsonb_build_object('id',j.id,'userId',j.subject_id,'owner',j.owner,'kind',j.kind,'payload',j.payload,'attempt',j.attempts,'leaseUntil',floor(extract(epoch FROM j.lease_until)*1000)::bigint);
END $f$;
CREATE FUNCTION ravdic_evoai_jobs_private.cancel_fixture(p_access text,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN false;END IF;
 UPDATE ravdic_evoai_jobs_private.jobs q SET cancel_requested=true,state='cancelled',worker_id=NULL,lease_hash=NULL,lease_until=NULL,result=NULL
 WHERE q.id=p_id AND q.subject_id=x.subject_id AND q.state IN('queued','running','paused','cancelled');
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_evoai_jobs_private.finish_fixture(p_id uuid,p_worker text,p_lease_hash bytea,p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE j ravdic_evoai_jobs_private.jobs%ROWTYPE;BEGIN
 IF p_id IS NULL OR octet_length(p_lease_hash) IS DISTINCT FROM 32 OR NOT ravdic_evoai_jobs_private.fixture_payload(p_result) THEN RETURN false;END IF;
 -- Lock owner before job row to match submit lock order and serialize event publication.
 SELECT * INTO j FROM ravdic_evoai_jobs_private.jobs q WHERE q.id=p_id;IF NOT FOUND THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(j.subject_id::text,0));
 SELECT * INTO j FROM ravdic_evoai_jobs_private.jobs q WHERE q.id=p_id FOR UPDATE;
 IF NOT FOUND OR j.state<>'running' OR j.cancel_requested OR j.worker_id IS DISTINCT FROM p_worker OR j.lease_hash IS DISTINCT FROM p_lease_hash OR j.lease_until<=statement_timestamp()
 OR NOT ravdic_evoai_jobs_private.allowed(j.subject_id,j.owner,j.background) THEN RETURN false;END IF;
 IF NOT ravdic_evoai_events_private.publish_fixture(j.subject_id,'job-'||j.id::text,j.owner,'result',p_result,statement_timestamp()+interval '10 minutes') THEN RETURN false;END IF;
 UPDATE ravdic_evoai_jobs_private.jobs q SET state='completed',result=p_result,worker_id=NULL,lease_hash=NULL,lease_until=NULL WHERE q.id=j.id;
 RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_jobs_private.reap_fixture(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 UPDATE ravdic_evoai_jobs_private.jobs q SET state=CASE WHEN q.cancel_requested OR NOT ravdic_evoai_jobs_private.allowed(q.subject_id,q.owner,q.background) THEN 'cancelled'
 WHEN q.retry_safe AND q.attempts<q.max_attempts THEN 'queued' ELSE 'failed' END,not_before=statement_timestamp(),worker_id=NULL,lease_hash=NULL,lease_until=NULL
 WHERE q.id IN(SELECT z.id FROM ravdic_evoai_jobs_private.jobs z WHERE z.state='running' AND z.lease_until<=statement_timestamp() ORDER BY z.lease_until LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_jobs_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
