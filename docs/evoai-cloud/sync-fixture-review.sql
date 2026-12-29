-- Isolated sync storage/revision rehearsal, NOT production sync or a client digest contract.
-- No real user data. The only allowed projection is a synthetic fixture marker.
BEGIN;
CREATE SCHEMA ravdic_evoai_sync_private;
REVOKE ALL ON SCHEMA ravdic_evoai_sync_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_sync_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_sync_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_sync_private.consent(
 subject_id uuid NOT NULL,device_id text NOT NULL,category text NOT NULL,
 allowed boolean NOT NULL,revision uuid NOT NULL DEFAULT gen_random_uuid(),
 PRIMARY KEY(subject_id,device_id,category),
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE,
 CHECK(category IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality'))
);
CREATE FUNCTION ravdic_evoai_sync_private.bump_consent() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN NEW.revision:=gen_random_uuid(); RETURN NEW; END $f$;
CREATE TRIGGER sync_consent_revision BEFORE UPDATE ON ravdic_evoai_sync_private.consent FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_sync_private.bump_consent();
CREATE TABLE ravdic_evoai_sync_private.counter(subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,current_revision bigint NOT NULL CHECK(current_revision BETWEEN 0 AND 9007199254740991));
CREATE TABLE ravdic_evoai_sync_private.records(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 owner text NOT NULL CHECK(owner IN('robot','waifu','shared')),
 category text NOT NULL,
 record_id text NOT NULL CHECK(char_length(record_id) BETWEEN 1 AND 300),
 event_id text NOT NULL,digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 device_id text NOT NULL,base_revision bigint NOT NULL,revision bigint NOT NULL,
 deleted boolean NOT NULL,value jsonb,
 PRIMARY KEY(subject_id,owner,category,record_id),
 UNIQUE(subject_id,revision),
 CHECK(category IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')),
 CHECK((deleted AND value IS NULL) OR(NOT deleted AND jsonb_typeof(value)='object'))
);
CREATE TABLE ravdic_evoai_sync_private.receipts(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,event_id text NOT NULL,request_hash bytea NOT NULL,
 revision bigint NOT NULL,digest text NOT NULL,owner text NOT NULL,category text NOT NULL,record_id text NOT NULL,PRIMARY KEY(subject_id,event_id)
);
CREATE TABLE ravdic_evoai_sync_private.cursors(
 cursor_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 device_id text NOT NULL,categories text[] NOT NULL,consent_versions uuid[] NOT NULL,position bigint NOT NULL,expires_at timestamptz NOT NULL
);
ALTER TABLE ravdic_evoai_sync_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_sync_private.consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_sync_private.counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_sync_private.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_sync_private.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_sync_private.cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_sync_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_sync_private.fixture_projection(p_category text,p_deleted boolean,p_value jsonb,p_digest text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
  SELECT CASE WHEN p_category IS DISTINCT FROM 'memory' OR coalesce(p_digest,'')!~'^[a-f0-9]{64}$' OR p_deleted IS NULL THEN false
 WHEN p_deleted THEN (p_value='null'::jsonb AND p_digest=encode(sha256(convert_to('null','UTF8')),'hex')) IS TRUE
 WHEN jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN false
 ELSE (p_value?'fixture' AND (SELECT count(*) FROM jsonb_object_keys(p_value))=1 AND jsonb_typeof(p_value->'fixture')='string'
 AND p_value->>'fixture'~'^synthetic-[A-Za-z0-9_-]{1,64}$' AND p_digest=encode(sha256(convert_to(p_value::text,'UTF8')),'hex')) IS TRUE END;
$f$;
CREATE FUNCTION ravdic_evoai_sync_private.push_fixture(p_access text,p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;i jsonb;c record;r ravdic_evoai_sync_private.receipts%ROWTYPE;current_rev bigint;newrev bigint;fp bytea;out_items jsonb:='[]';BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR octet_length(p_items::text)>65536 THEN RETURN jsonb_build_object('status',400);END IF;
 IF jsonb_array_length(p_items)>25 THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_sync_private.control WHERE singleton AND mode='fixture') THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 BEGIN
 FOR i IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(i) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'fixture request rejected' USING ERRCODE='22023';END IF;
  IF NOT(i?&ARRAY['version','product','userId','eventId','owner','category','recordId','digest','deleted','value','deviceId','baseRevision'])
   OR (SELECT count(*) FROM jsonb_object_keys(i))<>12 OR i->'version' IS DISTINCT FROM '1'::jsonb OR i->>'product' IS DISTINCT FROM 'evoai'
   OR EXISTS(SELECT 1 FROM jsonb_each(i) e WHERE e.key IN('userId','product','eventId','owner','category','recordId','digest','deviceId') AND jsonb_typeof(e.value)<>'string')
   OR jsonb_typeof(i->'userId')<>'string' OR i->>'userId'<>x.subject_id::text OR jsonb_typeof(i->'deviceId') IS DISTINCT FROM 'string' OR i->>'deviceId'<>x.device_id
   OR coalesce(i->>'eventId','')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR coalesce(i->>'owner','') NOT IN('robot','waifu','shared')
   OR coalesce(char_length(i->>'recordId'),0) NOT BETWEEN 1 AND 300 OR jsonb_typeof(i->'recordId')<>'string'
   OR jsonb_typeof(i->'deleted')<>'boolean' OR jsonb_typeof(i->'baseRevision')<>'number' OR coalesce(i->>'baseRevision','')!~'^[0-9]{1,16}$'
   
  THEN RAISE EXCEPTION 'fixture request rejected' USING ERRCODE='22023';END IF;
  IF (i->>'baseRevision')::bigint>9007199254740991 OR NOT ravdic_evoai_sync_private.fixture_projection(i->>'category',(i->>'deleted')::boolean,i->'value',i->>'digest') THEN RAISE EXCEPTION 'fixture projection rejected' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_sync_private.consent a WHERE a.subject_id=x.subject_id AND a.device_id=x.device_id AND a.category=i->>'category' AND a.allowed) THEN RAISE EXCEPTION 'fixture consent denied' USING ERRCODE='42501';END IF;
  fp:=sha256(convert_to(i::text,'UTF8'));
  SELECT * INTO r FROM ravdic_evoai_sync_private.receipts a WHERE a.subject_id=x.subject_id AND a.event_id=i->>'eventId';
  IF FOUND THEN
   IF r.request_hash<>fp THEN RAISE EXCEPTION 'fixture replay mismatch' USING ERRCODE='23505';END IF;
   out_items:=out_items||jsonb_build_array(jsonb_build_object('eventId',r.event_id,'digest',r.digest,'revision',r.revision));CONTINUE;
  END IF;
  SELECT a.revision INTO current_rev FROM ravdic_evoai_sync_private.records a WHERE a.subject_id=x.subject_id AND a.owner=i->>'owner' AND a.category=i->>'category' AND a.record_id=i->>'recordId';
  IF coalesce(current_rev,0)<>(i->>'baseRevision')::bigint THEN RAISE EXCEPTION 'fixture CAS conflict' USING ERRCODE='23505';END IF;
  INSERT INTO ravdic_evoai_sync_private.counter AS ct(subject_id,current_revision) VALUES(x.subject_id,1)
  ON CONFLICT(subject_id) DO UPDATE SET current_revision=ct.current_revision+1 RETURNING current_revision INTO newrev;
  INSERT INTO ravdic_evoai_sync_private.records(subject_id,owner,category,record_id,event_id,digest,device_id,base_revision,revision,deleted,value)
  VALUES(x.subject_id,i->>'owner',i->>'category',i->>'recordId',i->>'eventId',i->>'digest',x.device_id,(i->>'baseRevision')::bigint,newrev,(i->>'deleted')::boolean,CASE WHEN(i->>'deleted')::boolean THEN NULL ELSE i->'value' END)
  ON CONFLICT(subject_id,owner,category,record_id) DO UPDATE SET event_id=excluded.event_id,digest=excluded.digest,device_id=excluded.device_id,base_revision=excluded.base_revision,revision=excluded.revision,deleted=excluded.deleted,value=excluded.value;
  INSERT INTO ravdic_evoai_sync_private.receipts VALUES(x.subject_id,i->>'eventId',fp,newrev,i->>'digest',i->>'owner',i->>'category',i->>'recordId');
  out_items:=out_items||jsonb_build_array(jsonb_build_object('eventId',i->>'eventId','digest',i->>'digest','revision',newrev));
 END LOOP;
 EXCEPTION WHEN invalid_parameter_value THEN RETURN jsonb_build_object('status',400);WHEN insufficient_privilege THEN RETURN jsonb_build_object('status',403);WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
 END;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('items',out_items));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_private.pull_fixture(p_access text,p_cursor text,p_categories text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;cats text[];vers uuid[];old ravdic_evoai_sync_private.cursors%ROWTYPE;pos bigint:=0;newpos bigint;total bigint;items jsonb;more boolean;id uuid;BEGIN
 IF p_categories IS NULL OR cardinality(p_categories)>12 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z<>'memory') THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT coalesce(array_agg(DISTINCT z ORDER BY z),'{}') INTO cats FROM unnest(p_categories) z;
 IF cardinality(cats)<>cardinality(p_categories) THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_sync_private.control WHERE singleton AND mode='fixture') THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT coalesce(array_agg(c.revision ORDER BY c.category),'{}') INTO vers FROM ravdic_evoai_sync_private.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.category=ANY(cats) AND c.allowed;
 IF cardinality(vers)<>cardinality(cats) THEN RETURN jsonb_build_object('status',403);END IF;
 IF p_cursor IS NOT NULL THEN
  IF p_cursor!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('status',400);END IF;
  SELECT * INTO old FROM ravdic_evoai_sync_private.cursors c WHERE c.cursor_id=p_cursor::uuid AND c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.expires_at>statement_timestamp();
  IF NOT FOUND OR old.categories<>cats OR old.consent_versions<>vers THEN RETURN jsonb_build_object('status',409);END IF;
  pos:=old.position;
 END IF;
 SELECT coalesce(current_revision,0) INTO total FROM ravdic_evoai_sync_private.counter WHERE subject_id=x.subject_id;total:=coalesce(total,0);
 SELECT coalesce(jsonb_agg(q.value ORDER BY q.revision),'[]'),coalesce(max(q.revision),pos) INTO items,newpos FROM(
  SELECT a.revision,jsonb_build_object('version',1,'product','evoai','userId',a.subject_id,'owner',a.owner,'category',a.category,'recordId',a.record_id,'eventId',a.event_id,'digest',a.digest,'deviceId',a.device_id,'baseRevision',a.base_revision,'revision',a.revision,'deleted',a.deleted,'value',a.value) AS value
  FROM ravdic_evoai_sync_private.records a WHERE a.subject_id=x.subject_id AND a.category=ANY(cats) AND a.revision>pos ORDER BY a.revision LIMIT 50) q;
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_private.records a WHERE a.subject_id=x.subject_id AND a.category=ANY(cats) AND a.revision>newpos) INTO more;
 IF NOT more THEN newpos:=total;END IF;
 INSERT INTO ravdic_evoai_sync_private.cursors(subject_id,device_id,categories,consent_versions,position,expires_at)
 VALUES(x.subject_id,x.device_id,cats,vers,newpos,statement_timestamp()+interval '1 day') RETURNING cursor_id INTO id;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('cursor',id,'more',more,'items',items));
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_sync_private FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
