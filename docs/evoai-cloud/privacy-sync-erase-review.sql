-- Product-local sync erase rehearsal. No account deletion, external provider deletion or production install.
BEGIN;
CREATE SCHEMA ravdic_evoai_privacy_sync_v1;
REVOKE ALL ON SCHEMA ravdic_evoai_privacy_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_privacy_sync_v1.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')));
INSERT INTO ravdic_evoai_privacy_sync_v1.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_privacy_sync_v1.requests(
 receipt uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 device_id text NOT NULL,request_session uuid NOT NULL,request_key text NOT NULL,request_hash bytea NOT NULL,
 categories text[] NOT NULL,snapshot_revision bigint NOT NULL,affected integer NOT NULL CHECK(affected>=0),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),expires_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN('pending','completed','cancelled','stale')),confirm_key text,deleted_count integer,completed_at timestamptz,
 UNIQUE(subject_id,device_id,request_key),FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes'),
 CHECK((state='completed')=(confirm_key IS NOT NULL AND deleted_count IS NOT NULL AND completed_at IS NOT NULL))
);
ALTER TABLE ravdic_evoai_privacy_sync_v1.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_privacy_sync_v1.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_privacy_sync_v1 FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_privacy_sync_v1.control WHERE singleton AND mode='pilot') AND ravdic_evoai_sync_v1.enabled();
$f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.snapshot_json(r ravdic_evoai_privacy_sync_v1.requests) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT jsonb_build_object('receipt',r.receipt,'state',CASE WHEN r.state='pending' AND r.expires_at<=statement_timestamp() THEN 'expired' ELSE r.state END,
 'categories',r.categories,'affectedRecords',r.affected,'expiresAt',floor(extract(epoch FROM r.expires_at)*1000)::bigint,'scope','evoai-sync',
 'requiresReauth',true,'canConfirm',r.state='pending' AND r.expires_at>statement_timestamp() AND r.affected<=1000,'deletedCount',r.deleted_count);
$f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.request_erase(p_access text,p_categories text[],p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.requests%ROWTYPE;cats text[];fp bytea;rev bigint;n integer;
BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF p_categories IS NULL OR cardinality(p_categories) NOT BETWEEN 1 AND 12 OR cardinality(p_categories)<>(SELECT count(DISTINCT z) FROM unnest(p_categories) z)
 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality'))
 OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{15,95}$' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT array_agg(z ORDER BY z) INTO cats FROM unnest(p_categories) z;
 fp:=sha256(convert_to(jsonb_build_array('evoai-sync',cats)::text,'UTF8'));
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.requests z WHERE z.subject_id=x.subject_id AND z.device_id=x.device_id AND z.request_key=p_key;
 IF FOUND THEN IF r.request_hash=fp THEN RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.receipt));END IF;RETURN jsonb_build_object('status',409);END IF;
 SELECT revision INTO rev FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;rev:=coalesce(rev,0);
 SELECT count(*)::integer INTO n FROM ravdic_evoai_sync_v1.records z WHERE z.subject_id=x.subject_id AND z.category=ANY(cats) AND NOT z.deleted;
 INSERT INTO ravdic_evoai_privacy_sync_v1.requests(subject_id,device_id,request_session,request_key,request_hash,categories,snapshot_revision,affected,expires_at,state)
 VALUES(x.subject_id,x.device_id,x.session_id,p_key,fp,cats,rev,n,statement_timestamp()+interval '10 minutes','pending') RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.receipt));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.status(p_access text,p_receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.requests%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.snapshot_json(r));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.confirm(p_access text,p_receipt uuid,p_confirm boolean,p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.requests%ROWTYPE;rev bigint;n integer;changed integer;
BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF p_confirm IS DISTINCT FROM true OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{15,95}$' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 IF r.state='completed' THEN IF r.confirm_key=p_key THEN RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.snapshot_json(r));END IF;RETURN jsonb_build_object('status',409);END IF;
 IF r.state<>'pending' OR r.expires_at<=statement_timestamp() OR r.affected>1000 THEN RETURN jsonb_build_object('status',409);END IF;
 -- Explicit fresh first-party login after preview, same registered device, current product & MFA policy.
 IF NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions a WHERE a.id=x.session_id AND a.subject_id=x.subject_id AND a.device_id=x.device_id AND a.id<>r.request_session AND a.created_at>r.created_at AND a.created_at>statement_timestamp()-interval '5 minutes') THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT revision INTO rev FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;rev:=coalesce(rev,0);
 SELECT count(*)::integer INTO n FROM ravdic_evoai_sync_v1.records z WHERE z.subject_id=x.subject_id AND z.category=ANY(r.categories) AND NOT z.deleted;
 IF rev<>r.snapshot_revision OR n<>r.affected OR rev+n>9007199254740991 THEN
  UPDATE ravdic_evoai_privacy_sync_v1.requests z SET state='stale' WHERE z.receipt=r.receipt;
  RETURN jsonb_build_object('status',409);
 END IF;
 IF n>0 THEN
  WITH targets AS MATERIALIZED(SELECT z.subject_id,z.category,z.owner,z.record_id,z.revision,row_number() OVER(ORDER BY z.revision) seq FROM ravdic_evoai_sync_v1.records z WHERE z.subject_id=x.subject_id AND z.category=ANY(r.categories) AND NOT z.deleted)
  UPDATE ravdic_evoai_sync_v1.records z SET event_id='erase-'||gen_random_uuid()::text,device_id=x.device_id,base_revision=t.revision,revision=rev+t.seq,deleted=true,wire=z.tombstone_wire,digest=encode(sha256(convert_to(z.tombstone_wire,'UTF8')),'hex')
  FROM targets t WHERE z.subject_id=t.subject_id AND z.category=t.category AND z.owner=t.owner AND z.record_id=t.record_id;
  GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>n THEN RAISE EXCEPTION 'erase snapshot drift';END IF;
  UPDATE ravdic_evoai_sync_v1.counter c SET revision=rev+n WHERE c.subject_id=x.subject_id AND c.revision=rev;
  IF NOT FOUND THEN RAISE EXCEPTION 'erase counter drift';END IF;
 END IF;
 -- Invalidate queued writes/cursors, including unseen local records, on every consented device.
 WITH rotated AS(UPDATE ravdic_evoai_sync_v1.consent c SET epoch=gen_random_uuid() WHERE c.subject_id=x.subject_id AND c.category=ANY(r.categories) RETURNING c.subject_id,c.device_id)
 UPDATE ravdic_evoai_sync_v1.consent_config c SET revision=gen_random_uuid(),last_idem=NULL,last_request=NULL WHERE c.subject_id=x.subject_id AND EXISTS(SELECT 1 FROM rotated z WHERE z.device_id=c.device_id);
 UPDATE ravdic_evoai_privacy_sync_v1.requests z SET state='completed',confirm_key=p_key,deleted_count=n,completed_at=statement_timestamp() WHERE z.receipt=r.receipt RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.snapshot_json(r));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.cancel(p_access text,p_receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.requests%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 IF r.state='pending' THEN UPDATE ravdic_evoai_privacy_sync_v1.requests z SET state='cancelled' WHERE z.receipt=r.receipt RETURNING * INTO r;
 ELSIF r.state<>'cancelled' THEN RETURN jsonb_build_object('status',409);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.snapshot_json(r));
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_privacy_sync_v1 FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
GRANT USAGE ON SCHEMA ravdic_evoai_privacy_sync_v1 TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_privacy_sync_v1.request_erase(text,text[],text),ravdic_evoai_privacy_sync_v1.status(text,uuid),ravdic_evoai_privacy_sync_v1.confirm(text,uuid,boolean,text),ravdic_evoai_privacy_sync_v1.cancel(text,uuid) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_privacy_sync_v1.requests','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','UPDATE') OR has_function_privilege('authenticated','ravdic_evoai_privacy_sync_v1.confirm(text,uuid,boolean,text)','EXECUTE') THEN RAISE EXCEPTION 'privacy privilege drift';END IF;
END $f$;
ROLLBACK;
