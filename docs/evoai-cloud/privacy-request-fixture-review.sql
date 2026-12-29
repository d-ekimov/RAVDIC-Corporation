-- Isolated privacy intake only. ACCEPTED means request recorded, not data erased or exported.
-- Account scope is EvoAI product only until explicit RAVDIC-wide confirmation and policy.
BEGIN;
CREATE SCHEMA ravdic_evoai_privacy_private;
REVOKE ALL ON SCHEMA ravdic_evoai_privacy_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_privacy_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_privacy_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_privacy_private.requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 app_session_id uuid REFERENCES ravdic_desktop_grant_private.app_sessions(id) ON DELETE SET NULL,
 product text NOT NULL DEFAULT 'evoai' CHECK(product='evoai'),
 kind text NOT NULL CHECK(kind IN('erase','account','export')),
 categories text[] NOT NULL,
 idem_hash bytea NOT NULL CHECK(octet_length(idem_hash)=32),request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 state text NOT NULL CHECK(state IN('requested','awaiting_confirmation','processing','completed','cancelled','failed')),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(subject_id,kind,idem_hash)
);
ALTER TABLE ravdic_evoai_privacy_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_privacy_private.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_privacy_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_evoai_privacy_private.submit_fixture(p_access text,p_key text,p_kind text,p_categories text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_private.requests%ROWTYPE;cats text[];k bytea;fp bytea;BEGIN
 IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_privacy_private.control WHERE singleton AND mode='fixture') THEN RETURN jsonb_build_object('status',503);END IF;
 IF coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR coalesce(p_kind,'') NOT IN('erase','account','export') OR p_categories IS NULL OR cardinality(p_categories)>12
 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')) THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT coalesce(array_agg(DISTINCT z ORDER BY z),'{}') INTO cats FROM unnest(p_categories) z;
 IF cardinality(cats)<>cardinality(p_categories) OR(p_kind='erase' AND cardinality(cats)=0) OR(p_kind<>'erase' AND cardinality(cats)<>0) THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 k:=sha256(convert_to(p_key,'UTF8'));fp:=sha256(convert_to(jsonb_build_object('kind',p_kind,'product','evoai','categories',cats)::text,'UTF8'));
 SELECT * INTO r FROM ravdic_evoai_privacy_private.requests q WHERE q.subject_id=x.subject_id AND q.kind=p_kind AND q.idem_hash=k;
 IF FOUND THEN IF r.request_hash<>fp THEN RETURN jsonb_build_object('status',409);END IF;RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.id));END IF;
 -- No duplicate active privacy workflows, no operations on auth.users, wallets or other products.
 IF EXISTS(SELECT 1 FROM ravdic_evoai_privacy_private.requests q WHERE q.subject_id=x.subject_id AND q.kind=p_kind AND q.state IN('requested','awaiting_confirmation','processing')) THEN RETURN jsonb_build_object('status',409);END IF;
 INSERT INTO ravdic_evoai_privacy_private.requests(subject_id,app_session_id,kind,categories,idem_hash,request_hash,state)
 VALUES(x.subject_id,x.session_id,p_kind,cats,k,fp,CASE WHEN p_kind='account' OR p_kind='erase' THEN 'awaiting_confirmation' ELSE 'requested' END) RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.id));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_private.status_fixture(p_access text,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_private.requests%ROWTYPE;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_private.requests q WHERE q.subject_id=x.subject_id AND q.id=p_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('receipt',r.id,'kind',r.kind,'product',r.product,'categories',r.categories,'state',r.state));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_private.cancel_fixture(p_access text,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN false;END IF;
 UPDATE ravdic_evoai_privacy_private.requests q SET state='cancelled' WHERE q.subject_id=x.subject_id AND q.id=p_id AND q.state IN('awaiting_confirmation','requested','cancelled');
 RETURN FOUND;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_privacy_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
