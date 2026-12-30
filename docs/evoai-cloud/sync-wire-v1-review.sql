-- Default-disabled server synchronization candidate. Exact v1 wire text; no live data.
BEGIN;
CREATE SCHEMA ravdic_evoai_sync_v1;
REVOKE ALL ON SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_sync_v1.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')));
INSERT INTO ravdic_evoai_sync_v1.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_sync_v1.consent_config(
 subject_id uuid NOT NULL,device_id text NOT NULL,revision uuid NOT NULL DEFAULT gen_random_uuid(),
 last_idem text,last_request bytea,PRIMARY KEY(subject_id,device_id),
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE
);
CREATE TABLE ravdic_evoai_sync_v1.consent(
 subject_id uuid NOT NULL,device_id text NOT NULL,category text NOT NULL CHECK(category IN('emotion','profile','settings')),epoch uuid NOT NULL DEFAULT gen_random_uuid(),
 PRIMARY KEY(subject_id,device_id,category),FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_evoai_sync_v1.consent_config(subject_id,device_id) ON DELETE CASCADE
);
CREATE TABLE ravdic_evoai_sync_v1.counter(subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991));
CREATE TABLE ravdic_evoai_sync_v1.records(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,category text NOT NULL CHECK(category IN('emotion','profile','settings')),owner text NOT NULL CHECK(owner IN('robot','waifu','shared')),record_id text NOT NULL CHECK(record_id='main'),
 event_id text NOT NULL,device_id text NOT NULL,digest text NOT NULL CHECK(digest~'^[a-f0-9]{64}$'),deleted boolean NOT NULL,wire text NOT NULL,
 base_revision bigint NOT NULL,revision bigint NOT NULL,PRIMARY KEY(subject_id,category,owner,record_id),UNIQUE(subject_id,revision),
 CHECK((category='emotion' AND owner IN('robot','waifu')) OR(category IN('profile','settings') AND owner='shared')),
 CHECK(octet_length(wire)<=12582912),CHECK(encode(sha256(convert_to(wire,'UTF8')),'hex')=digest)
);
CREATE TABLE ravdic_evoai_sync_v1.receipts(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,event_id text NOT NULL,fingerprint bytea NOT NULL,digest text NOT NULL,revision bigint NOT NULL,
 PRIMARY KEY(subject_id,event_id)
);
DO $f$ DECLARE n text;BEGIN FOR n IN SELECT unnest(ARRAY['control','consent_config','consent','counter','records','receipts']) LOOP EXECUTE format('ALTER TABLE ravdic_evoai_sync_v1.%I ENABLE ROW LEVEL SECURITY',n);END LOOP;END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_sync_v1.enabled() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.control WHERE singleton AND mode='pilot');
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.config_json(p_subject uuid,p_device text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('revision',(SELECT revision FROM ravdic_evoai_sync_v1.consent_config c WHERE c.subject_id=p_subject AND c.device_id=p_device),
 'epochs',coalesce((SELECT jsonb_object_agg(category,epoch) FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=p_subject AND c.device_id=p_device),'{}'::jsonb),
 'availableCategories',jsonb_build_array('emotion','profile','settings'));
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.identity(p_access text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('userId',x.subject_id,'deviceId',x.device_id) FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access) x WHERE ravdic_evoai_sync_v1.enabled();
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.get_consent(p_access text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_sync_v1.config_json(x.subject_id,x.device_id));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.set_consent(p_access text,p_expected uuid,p_categories text[],p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;cfg ravdic_evoai_sync_v1.consent_config%ROWTYPE;fp bytea;
BEGIN
 IF p_categories IS NULL OR cardinality(p_categories)>3 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('emotion','profile','settings')) OR cardinality(p_categories)<>(SELECT count(DISTINCT z) FROM unnest(p_categories) z) OR coalesce(p_key,'')!~'^[A-Za-z0-9_-]{16,128}$' THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 fp:=sha256(convert_to(jsonb_build_array(p_expected,p_categories)::text,'UTF8'));
 SELECT * INTO cfg FROM ravdic_evoai_sync_v1.consent_config c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id;
 IF FOUND THEN
  IF cfg.last_idem=p_key THEN IF cfg.last_request=fp THEN RETURN jsonb_build_object('status',200,'data',ravdic_evoai_sync_v1.config_json(x.subject_id,x.device_id));ELSE RETURN jsonb_build_object('status',409);END IF;END IF;
  IF cfg.revision IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('status',409);END IF;
  UPDATE ravdic_evoai_sync_v1.consent_config c SET revision=gen_random_uuid(),last_idem=p_key,last_request=fp WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id;
 ELSE
  IF p_expected IS NOT NULL THEN RETURN jsonb_build_object('status',409);END IF;
  INSERT INTO ravdic_evoai_sync_v1.consent_config(subject_id,device_id,last_idem,last_request) VALUES(x.subject_id,x.device_id,p_key,fp);
 END IF;
 DELETE FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND NOT(c.category=ANY(p_categories));
 INSERT INTO ravdic_evoai_sync_v1.consent(subject_id,device_id,category) SELECT x.subject_id,x.device_id,z FROM unnest(p_categories) z ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_sync_v1.config_json(x.subject_id,x.device_id));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.valid_projection(p_category text,v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $f$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
 IF p_category='emotion' THEN
  RETURN (v?&ARRAY['name','level','at'] AND (SELECT count(*) FROM jsonb_object_keys(v))=3
   AND jsonb_typeof(v->'name')='string' AND v->>'name' IN('neutral','joy','interest','focus','surprise','irritation','boredom','playful','concern','tired') AND v->>'name'!~'[[:cntrl:]]'
   AND v->>'name'!~*'(-----BEGIN .*PRIVATE KEY|Bearer[[:space:]]+[^[:space:]]+|(api[_ -]?key|password|пароль|secret|токен)[[:space:]]*[:=][[:space:]]*[^[:space:]]+|data:[^,[:space:]]+;base64,)'
   AND jsonb_typeof(v->'level')='number' AND jsonb_typeof(v->'at')='number' AND CASE WHEN v->>'at'~'^[0-9]{1,16}$' THEN (v->>'at')::bigint<=9007199254740991 ELSE false END) IS TRUE;
 ELSIF p_category='profile' THEN
  IF NOT(v?&ARRAY['version','revision','values']) OR (SELECT count(*) FROM jsonb_object_keys(v))<>3 OR v->'version' IS DISTINCT FROM '1'::jsonb OR jsonb_typeof(v->'revision') IS DISTINCT FROM 'number' OR jsonb_typeof(v->'values') IS DISTINCT FROM 'object' THEN RETURN false;END IF;
  RETURN (CASE WHEN v->>'revision'~'^[0-9]{1,16}$' THEN (v->>'revision')::bigint BETWEEN 1 AND 9007199254740991 ELSE false END
   AND (v->'values')?&ARRAY['displayName','currency'] AND (SELECT count(*) FROM jsonb_object_keys(v->'values'))=2
   AND jsonb_typeof(v->'values'->'displayName')='string' AND char_length(v->'values'->>'displayName')<=80 AND v->'values'->>'displayName'!~'[[:cntrl:]]'
   AND v->'values'->>'displayName'!~*'(-----BEGIN .*PRIVATE KEY|Bearer[[:space:]]+[^[:space:]]+|(api[_ -]?key|password|пароль|secret|токен)[[:space:]]*[:=][[:space:]]*[^[:space:]]+|data:[^,[:space:]]+;base64,)'
   AND jsonb_typeof(v->'values'->'currency')='string' AND v->'values'->>'currency' IN('','UAH','USD','EUR')) IS TRUE;
 ELSIF p_category='settings' THEN
  RETURN (v?&ARRAY['uiTheme','uiLanguage','uiAccent','uiScale','reduceMotion','showInterfacePortraits','responseLength','allowQuestions','allowTopics','autoScroll','ttsPlaybackRate']
   AND (SELECT count(*) FROM jsonb_object_keys(v))=11
   AND v->'uiTheme' IN('"dark"'::jsonb,'"light"'::jsonb)
   AND v->'uiLanguage' IN('"ru"'::jsonb,'"en"'::jsonb)
   AND v->'uiAccent' IN('"purple"'::jsonb,'"blue"'::jsonb,'"teal"'::jsonb)
   AND v->'uiScale' IN('90'::jsonb,'100'::jsonb,'110'::jsonb,'125'::jsonb)
   AND v->'responseLength' IN('"short"'::jsonb,'"normal"'::jsonb,'"detailed"'::jsonb,'"adaptive"'::jsonb)
   AND v->'ttsPlaybackRate' IN('0.75'::jsonb,'1'::jsonb,'1.25'::jsonb,'1.5'::jsonb)
   AND NOT EXISTS(SELECT 1 FROM jsonb_each(v) e WHERE e.key IN('reduceMotion','showInterfacePortraits','allowQuestions','allowTopics','autoScroll') AND jsonb_typeof(e.value)<>'boolean')) IS TRUE;
 END IF;RETURN false;
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.push(p_access text,p_items jsonb,p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;i jsonb;w jsonb;v jsonb;r ravdic_evoai_sync_v1.receipts%ROWTYPE;old ravdic_evoai_sync_v1.records%ROWTYPE;fp bytea;new_rev bigint;out_items jsonb:='[]';expected_key text;
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR octet_length(p_items::text)>25165824 THEN RETURN jsonb_build_object('status',400);END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 25 OR coalesce(p_key,'')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 BEGIN
 SELECT encode(sha256(convert_to('['||string_agg(to_jsonb(e.value->>'eventId')::text,',' ORDER BY e.ordinality)||']','UTF8')),'hex') INTO expected_key FROM jsonb_array_elements(p_items) WITH ORDINALITY e;
 IF expected_key IS DISTINCT FROM p_key OR (SELECT count(DISTINCT value->>'eventId') FROM jsonb_array_elements(p_items))<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'batch' USING ERRCODE='22023';END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(i) IS DISTINCT FROM 'object' OR NOT(i?&ARRAY['eventId','owner','category','recordId','digest','deleted','deviceId','baseRevision','consentEpoch','wire']) OR (SELECT count(*) FROM jsonb_object_keys(i))<>10
  OR EXISTS(SELECT 1 FROM jsonb_each(i) e WHERE e.key NOT IN('deleted','baseRevision') AND jsonb_typeof(e.value)<>'string')
  OR i->>'eventId'!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR NOT ((i->>'category'='emotion' AND i->>'owner' IN('robot','waifu')) OR (i->>'category' IN('profile','settings') AND i->>'owner'='shared')) OR i->>'recordId'<>'main' OR i->>'deviceId'<>x.device_id
  OR jsonb_typeof(i->'deleted')<>'boolean' OR jsonb_typeof(i->'baseRevision')<>'number' OR i->>'baseRevision'!~'^[0-9]{1,16}$' OR (i->>'baseRevision')::bigint>9007199254740991
  OR i->>'digest'!~'^[a-f0-9]{64}$' OR i->>'consentEpoch'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR octet_length(i->>'wire')>12582912
  OR encode(sha256(convert_to(i->>'wire','UTF8')),'hex')<>i->>'digest' THEN RAISE EXCEPTION 'wire' USING ERRCODE='22023';END IF;
  w:=(i->>'wire')::jsonb;IF jsonb_typeof(w)<>'array' OR jsonb_array_length(w)<>7 THEN RAISE EXCEPTION 'wire' USING ERRCODE='22023';END IF;v:=w->6;
  IF w IS DISTINCT FROM jsonb_build_array('evoai',x.subject_id::text,i->>'category',i->>'owner',i->>'recordId',(i->>'deleted')::boolean,v) THEN RAISE EXCEPTION 'wire identity' USING ERRCODE='22023';END IF;
  IF (i->>'deleted')::boolean THEN IF v IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'tombstone' USING ERRCODE='22023';END IF;
  ELSE
   IF NOT ravdic_evoai_sync_v1.valid_projection(i->>'category',v) THEN RAISE EXCEPTION 'projection' USING ERRCODE='22023';END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.category=i->>'category' AND c.epoch=(i->>'consentEpoch')::uuid) THEN RAISE EXCEPTION 'consent epoch' USING ERRCODE='42501';END IF;
  fp:=sha256(convert_to(i::text,'UTF8'));
  SELECT * INTO r FROM ravdic_evoai_sync_v1.receipts q WHERE q.subject_id=x.subject_id AND q.event_id=i->>'eventId';
  IF FOUND THEN
   IF r.fingerprint<>fp THEN RAISE EXCEPTION 'replay' USING ERRCODE='23505';END IF;
   out_items:=out_items||jsonb_build_array(jsonb_build_object('eventId',r.event_id,'digest',r.digest,'revision',r.revision));CONTINUE;
  END IF;
  SELECT * INTO old FROM ravdic_evoai_sync_v1.records q WHERE q.subject_id=x.subject_id AND q.category=i->>'category' AND q.owner=i->>'owner' AND q.record_id=i->>'recordId';
  IF coalesce(old.revision,0)<>(i->>'baseRevision')::bigint OR coalesce(old.deleted,false) THEN RAISE EXCEPTION 'CAS or permanent tombstone' USING ERRCODE='23505';END IF;
  INSERT INTO ravdic_evoai_sync_v1.counter AS c VALUES(x.subject_id,1) ON CONFLICT(subject_id) DO UPDATE SET revision=c.revision+1 RETURNING revision INTO new_rev;
  INSERT INTO ravdic_evoai_sync_v1.records VALUES(x.subject_id,i->>'category',i->>'owner',i->>'recordId',i->>'eventId',x.device_id,i->>'digest',(i->>'deleted')::boolean,i->>'wire',(i->>'baseRevision')::bigint,new_rev)
  ON CONFLICT(subject_id,category,owner,record_id) DO UPDATE SET event_id=excluded.event_id,device_id=excluded.device_id,digest=excluded.digest,deleted=excluded.deleted,wire=excluded.wire,base_revision=excluded.base_revision,revision=excluded.revision;
  INSERT INTO ravdic_evoai_sync_v1.receipts VALUES(x.subject_id,i->>'eventId',fp,i->>'digest',new_rev);
  out_items:=out_items||jsonb_build_array(jsonb_build_object('eventId',i->>'eventId','digest',i->>'digest','revision',new_rev));
 END LOOP;
 EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('status',400);WHEN insufficient_privilege THEN RETURN jsonb_build_object('status',403);WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
 END;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('items',out_items));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.pull(p_access text,p_categories text[],p_scope text,p_position bigint,p_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;epochs uuid[];scope text;total bigint;newpos bigint;items jsonb;more boolean;
BEGIN
 IF p_categories IS NULL OR cardinality(p_categories) NOT BETWEEN 1 AND 3 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('emotion','profile','settings')) OR cardinality(p_categories)<>(SELECT count(DISTINCT z) FROM unnest(p_categories) z) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_position IS NULL OR p_position NOT BETWEEN 0 AND 9007199254740991 OR (p_scope IS NULL AND p_position<>0) THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT coalesce(array_agg(c.epoch ORDER BY c.category),'{}') INTO epochs FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.category=ANY(p_categories);
 IF cardinality(epochs)<>cardinality(p_categories) THEN RETURN jsonb_build_object('status',403);END IF;
 scope:=encode(sha256(convert_to(jsonb_build_array('evoai',x.subject_id,x.device_id,p_categories,epochs)::text,'UTF8')),'hex');
 SELECT revision INTO total FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;total:=coalesce(total,0);
 IF (p_scope IS NOT NULL AND p_scope<>scope) OR p_position>total THEN RETURN jsonb_build_object('status',409);END IF;
 SELECT coalesce(jsonb_agg(q.item ORDER BY q.revision),'[]'),coalesce(max(q.revision),p_position) INTO items,newpos FROM(
  SELECT a.revision,jsonb_build_object('userId',a.subject_id,'owner',a.owner,'category',a.category,'recordId',a.record_id,'eventId',a.event_id,'digest',a.digest,'deviceId',a.device_id,'baseRevision',a.base_revision,'revision',a.revision,'deleted',a.deleted,'wire',a.wire) AS item
  FROM ravdic_evoai_sync_v1.records a WHERE a.subject_id=x.subject_id AND a.category=ANY(p_categories) AND a.revision>p_position ORDER BY a.revision LIMIT p_limit) q;
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.records a WHERE a.subject_id=x.subject_id AND a.category=ANY(p_categories) AND a.revision>newpos) INTO more;
 IF NOT more THEN newpos:=total;END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('scope',scope,'position',newpos,'more',more,'items',items));
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
