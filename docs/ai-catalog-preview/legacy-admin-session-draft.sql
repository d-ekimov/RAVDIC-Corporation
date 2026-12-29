-- RAVDIC legacy administration current-session fence, rollback-only review.
-- Metadata hashes bind exact existing function definitions. No source body or user data copied.
-- No activation, new roles, grants, or changes to ordinary support/dialogue ownership behavior.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
CREATE SCHEMA ravdic_legacy_admin_session_private;
REVOKE ALL ON SCHEMA ravdic_legacy_admin_session_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_legacy_admin_session_private.current_aal2() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid:=auth.uid();c jsonb:=auth.jwt();sid uuid;BEGIN
 IF a IS NULL OR c->>'role' IS DISTINCT FROM 'authenticated' OR c->>'sub' IS DISTINCT FROM a::text OR c->>'aal' IS DISTINCT FROM 'aal2' OR c->>'client_id' IS NOT NULL
 OR coalesce(c->>'session_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR coalesce(c->>'exp','')!~'^[0-9]{1,12}$' THEN RETURN false;END IF;
 IF (c->>'exp')::numeric<=extract(epoch FROM statement_timestamp()) THEN RETURN false;END IF;
 sid:=(c->>'session_id')::uuid;
 RETURN EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
 WHERE s.id=sid AND s.user_id=a AND s.oauth_client_id IS NULL AND s.aal::text='aal2' AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
 AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND u.confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
 AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified' AND (s.factor_id IS NULL OR s.factor_id=f.id)));
END $f$;
CREATE FUNCTION ravdic_legacy_admin_session_private.assert_aal2() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
BEGIN IF NOT ravdic_legacy_admin_session_private.current_aal2() THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;END $f$;
CREATE FUNCTION ravdic_legacy_admin_session_private.lock_aal2() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $f$
DECLARE a uuid:=auth.uid();sid uuid;factor uuid;BEGIN
 PERFORM ravdic_legacy_admin_session_private.assert_aal2();sid:=(auth.jwt()->>'session_id')::uuid;
 SELECT s.factor_id INTO factor FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id WHERE s.id=sid AND s.user_id=a FOR SHARE OF s,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM auth.mfa_factors f WHERE f.user_id=a AND f.status::text='verified' AND (factor IS NULL OR factor=f.id) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;
 PERFORM ravdic_legacy_admin_session_private.assert_aal2();
END $f$;
REVOKE ALL ON FUNCTION ravdic_legacy_admin_session_private.current_aal2(),ravdic_legacy_admin_session_private.assert_aal2(),ravdic_legacy_admin_session_private.lock_aal2() FROM PUBLIC,anon,authenticated,service_role;

DO $f$
DECLARE target record;oid_before oid;old_def text;new_def text;old_body text;new_body text;anchor text;pos integer;old_acl aclitem[];old_owner oid;old_config text[];old_vol "char";old_sec boolean;patched integer:=0;
BEGIN
 FOR target IN SELECT * FROM (VALUES
('public','ravdic_admin_product_access_overview','integer, integer','b2eddb4e324dba5b2370a5d8cd936b7c','assert','s',true),
('public','ravdic_admin_user_overview','integer','c31ba86e555c0cfd3186b02716dfc44a','assert','s',true),
('public','ravdic_assign_role','uuid, text','5c8b40d98483b1bcb6581bfc7a6a14f5','lock','v',true),
('public','ravdic_get_audit_log','integer, integer','061c294134af57e110bf7e02ece57e25','assert','s',true),
('public','ravdic_get_support_tickets','text, integer, integer','61a1b617258d3224626bd78b7545acc7','assert','s',true),
('public','ravdic_get_users','integer, integer','95236cdc21e2426163c6eee238b1235d','assert','s',true),
('public','ravdic_revoke_role','uuid, text','4d0d2c595fde8f367437e551154f0de2','lock','v',true),
('public','ravdic_update_support_ticket','uuid, text, timestamp with time zone, text, text','a8c1d1ed49a5079a846d0f539aa79b56','lock','v',true),
('ravdic_bonus_admin_private','assert_owner','uuid','80680c9c0fc65bd5eee24d64acb78f69','assert','s',false),
('ravdic_catalog_admin_private','assert_owner','','60ae478117da4c86d27e2f834ad473f6','assert','s',false),
('ravdic_cms_private','assert_admin','','4a7575dc4ede63e382ed98c528b46db3','assert','v',false),
('ravdic_diagnostics_private','snapshot','','bac1fc1d7cc98616ef60d0ca3a67bb84','assert','s',true),
('ravdic_dialogues_private','admin_kind','','c2552ed93d2ea3f6da5f5924a32bfa56','dialogue','s',true),
('ravdic_finance_read_private','assert_owner','','b8e49df8c45cebf1b66ad06258934b5f','assert','s',false),
('ravdic_notifications_private','admin_overview','','3a169c70a44a1c04f0d2fb65bde78966','assert','s',true),
('ravdic_product_admin_private','assert_owner','uuid','44c23183a6b24f2214597f1facf1346a','assert','s',false),
('ravdic_support_quality_private','assert_owner','','ebf7e43a2bc39bfde0924c1b86cfc283','assert','s',false),
('ravdic_support_quality_private','read_messages','uuid, integer, integer, boolean','85f05035b6aa4cd56949178b4faea8fb','staff','s',true),
('ravdic_user_admin_private','search_users','text, integer, integer','273dcb92cdfa7b9a389830f77cf063f0','assert','s',true),
('ravdic_user_admin_private','user_detail','uuid','2039bafe9848763f680f135df6fc37ae','assert','s',true)
 ) AS expected(schema_name,func_name,signature,definition_md5,patch_kind,volatility,is_definer)
 LOOP
  oid_before:=to_regprocedure(format('%I.%I(%s)',target.schema_name,target.func_name,target.signature));
  IF oid_before IS NULL THEN RAISE EXCEPTION 'Missing reviewed function %.%',target.schema_name,target.func_name;END IF;
  SELECT pg_get_functiondef(p.oid),p.prosrc,p.proacl,p.proowner,p.proconfig,p.provolatile,p.prosecdef INTO old_def,old_body,old_acl,old_owner,old_config,old_vol,old_sec FROM pg_proc p WHERE p.oid=oid_before;
  IF md5(old_def) IS DISTINCT FROM target.definition_md5 OR pg_get_userbyid(old_owner)<>'postgres' OR old_vol::text<>target.volatility OR old_sec IS DISTINCT FROM target.is_definer
  THEN RAISE EXCEPTION 'Reviewed definition drift %.%',target.schema_name,target.func_name;END IF;
  IF has_function_privilege('anon',oid_before,'execute') THEN RAISE EXCEPTION 'Unexpected guest grant %.%',target.schema_name,target.func_name;END IF;
  IF target.patch_kind='dialogue' THEN
   anchor:='auth.jwt()->>''aal''=''aal2''';
   IF length(old_body)-length(replace(old_body,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Dialogue anchor mismatch';END IF;
   new_body:=replace(old_body,anchor,anchor||' AND ravdic_legacy_admin_session_private.current_aal2()');
  ELSIF target.patch_kind='staff' THEN
   anchor:='IF p_staff THEN';
   IF length(old_body)-length(replace(old_body,anchor,''))<>length(anchor) THEN RAISE EXCEPTION 'Staff anchor mismatch';END IF;
   new_body:=replace(old_body,anchor,anchor||E'\n  PERFORM ravdic_legacy_admin_session_private.assert_aal2();');
  ELSE
   pos:=strpos(old_body,'BEGIN');
   IF pos=0 THEN RAISE EXCEPTION 'Function BEGIN anchor missing';END IF;
   new_body:=substr(old_body,1,pos+4)||E'\n PERFORM ravdic_legacy_admin_session_private.'||(CASE WHEN target.patch_kind='lock' THEN 'lock_aal2' ELSE 'assert_aal2' END)||E'();\n'||substr(old_body,pos+5);
  END IF;
  IF length(old_def)-length(replace(old_def,old_body,''))<>length(old_body) OR new_body=old_body THEN RAISE EXCEPTION 'Function body anchor mismatch';END IF;
  new_def:=replace(old_def,old_body,new_body);
  EXECUTE new_def;
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=oid_before AND p.prosrc=new_body AND p.proowner=old_owner AND p.proacl IS NOT DISTINCT FROM old_acl AND p.proconfig IS NOT DISTINCT FROM old_config AND p.provolatile=old_vol AND p.prosecdef=old_sec)
  THEN RAISE EXCEPTION 'Function identity or ACL drift %.%',target.schema_name,target.func_name;END IF;
  patched:=patched+1;
 END LOOP;
 IF patched<>20 THEN RAISE EXCEPTION 'Incomplete reviewed target set';END IF;
END $f$;
ROLLBACK;
