-- Data portability review: authenticated product-local current-state pages only.
-- No export to third parties, no server-side duplicate archive, no global account/financial/Telegram export.
BEGIN;
CREATE TABLE ravdic_evoai_privacy_sync_v1.export_requests(
 receipt uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 device_id text NOT NULL,request_session uuid NOT NULL,request_key text NOT NULL,
 snapshot_revision bigint NOT NULL,record_count integer NOT NULL CHECK(record_count>=0),wire_bytes bigint NOT NULL CHECK(wire_bytes>=0),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),expires_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN('pending','cancelled','stale')),
 UNIQUE(subject_id,device_id,request_key),FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
ALTER TABLE ravdic_evoai_privacy_sync_v1.export_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_evoai_privacy_sync_v1.export_requests FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.export_json(r ravdic_evoai_privacy_sync_v1.export_requests) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT jsonb_build_object('receipt',r.receipt,'state',CASE WHEN r.state='pending' AND r.expires_at<=statement_timestamp() THEN 'expired' ELSE r.state END,'scope','evoai-sync','records',r.record_count,'bytes',r.wire_bytes,
 'expiresAt',floor(extract(epoch FROM r.expires_at)*1000)::bigint,'requiresReauth',true,'canExport',r.state='pending' AND r.expires_at>statement_timestamp() AND r.record_count<=1000 AND r.wire_bytes<=67108864);
$f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.request_export(p_access text,p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.export_requests%ROWTYPE;rev bigint;n integer;bytes bigint;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{15,95}$' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.export_requests z WHERE z.subject_id=x.subject_id AND z.device_id=x.device_id AND z.request_key=p_key;
 IF FOUND THEN RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.receipt));END IF;
 SELECT revision INTO rev FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;rev:=coalesce(rev,0);
 SELECT count(*)::integer,coalesce(sum(octet_length(z.wire)),0)::bigint INTO n,bytes FROM ravdic_evoai_sync_v1.records z WHERE z.subject_id=x.subject_id AND NOT z.deleted;
 INSERT INTO ravdic_evoai_privacy_sync_v1.export_requests(subject_id,device_id,request_session,request_key,snapshot_revision,record_count,wire_bytes,expires_at,state)
 VALUES(x.subject_id,x.device_id,x.session_id,p_key,rev,n,bytes,statement_timestamp()+interval '10 minutes','pending') RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true,'receipt',r.receipt));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.export_status(p_access text,p_receipt uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.export_requests%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.export_requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.export_json(r));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.export_page(p_access text,p_receipt uuid,p_scope text,p_position bigint,p_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.export_requests%ROWTYPE;rev bigint;scope text;items jsonb;newpos bigint;more boolean;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF p_receipt IS NULL OR p_position IS NULL OR p_position NOT BETWEEN 0 AND 9007199254740991 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR(p_scope IS NULL AND p_position<>0) THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.export_requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 IF r.state<>'pending' OR r.expires_at<=statement_timestamp() OR r.record_count>1000 OR r.wire_bytes>67108864 THEN RETURN jsonb_build_object('status',409);END IF;
 -- Explicit recent first-party login after request. Full own export includes separately consented shared records, but never another account.
 IF NOT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.app_sessions a WHERE a.id=x.session_id AND a.subject_id=x.subject_id AND a.device_id=x.device_id AND a.id<>r.request_session AND a.created_at>r.created_at AND a.created_at>statement_timestamp()-interval '5 minutes') THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT revision INTO rev FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;rev:=coalesce(rev,0);
 IF rev<>r.snapshot_revision THEN UPDATE ravdic_evoai_privacy_sync_v1.export_requests z SET state='stale' WHERE z.receipt=r.receipt;RETURN jsonb_build_object('status',409);END IF;
 scope:=encode(sha256(convert_to(jsonb_build_array('evoai-sync-export',r.receipt,x.subject_id,x.device_id,r.snapshot_revision)::text,'UTF8')),'hex');
 IF (p_scope IS NOT NULL AND p_scope<>scope) OR p_position>rev THEN RETURN jsonb_build_object('status',409);END IF;
 SELECT coalesce(jsonb_agg(q.item ORDER BY q.revision),'[]'),coalesce(max(q.revision),p_position) INTO items,newpos FROM(
  SELECT a.revision,jsonb_build_object('userId',a.subject_id,'owner',a.owner,'category',a.category,'recordId',a.record_id,'eventId',a.event_id,'digest',a.digest,'deviceId',a.device_id,'baseRevision',a.base_revision,'revision',a.revision,'deleted',a.deleted,'wire',a.wire) AS item
  FROM (SELECT z.*,sum(octet_length(z.wire)+2048) OVER(ORDER BY z.revision) AS page_bytes FROM(SELECT a.* FROM ravdic_evoai_sync_v1.records a WHERE a.subject_id=x.subject_id AND NOT a.deleted AND a.revision>p_position ORDER BY a.revision LIMIT p_limit) z) a WHERE a.page_bytes<=12582912) q;
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.records a WHERE a.subject_id=x.subject_id AND NOT a.deleted AND a.revision>newpos) INTO more;
 IF NOT more THEN newpos:=rev;END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('scope',scope,'position',newpos,'more',more,'items',items,'snapshotRevision',rev));
END $f$;
CREATE FUNCTION ravdic_evoai_privacy_sync_v1.export_cancel(p_access text,p_receipt uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;r ravdic_evoai_privacy_sync_v1.export_requests%ROWTYPE;BEGIN
 IF NOT ravdic_evoai_privacy_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO r FROM ravdic_evoai_privacy_sync_v1.export_requests z WHERE z.receipt=p_receipt AND z.subject_id=x.subject_id AND z.device_id=x.device_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 IF r.state='pending' THEN UPDATE ravdic_evoai_privacy_sync_v1.export_requests z SET state='cancelled' WHERE z.receipt=r.receipt RETURNING * INTO r;END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_privacy_sync_v1.export_json(r));
END $f$;
REVOKE ALL ON FUNCTION ravdic_evoai_privacy_sync_v1.export_json(ravdic_evoai_privacy_sync_v1.export_requests),ravdic_evoai_privacy_sync_v1.request_export(text,text),ravdic_evoai_privacy_sync_v1.export_status(text,uuid),ravdic_evoai_privacy_sync_v1.export_page(text,uuid,text,bigint,integer),ravdic_evoai_privacy_sync_v1.export_cancel(text,uuid) FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_privacy_sync_v1.request_export(text,text),ravdic_evoai_privacy_sync_v1.export_status(text,uuid),ravdic_evoai_privacy_sync_v1.export_page(text,uuid,text,bigint,integer),ravdic_evoai_privacy_sync_v1.export_cancel(text,uuid) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_privacy_sync_v1.export_requests','SELECT') OR has_function_privilege('authenticated','ravdic_evoai_privacy_sync_v1.export_page(text,uuid,text,bigint,integer)','EXECUTE') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','SELECT') THEN RAISE EXCEPTION 'export privilege drift';END IF;
END $f$;
ROLLBACK;
