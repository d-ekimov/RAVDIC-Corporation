-- Default-disabled server synchronization candidate. Exact v1 wire text; no live data.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $pre$ BEGIN
 IF to_regnamespace('ravdic_evoai_sync_v1') IS NOT NULL OR to_regrole('ravdic_evoai_gateway') IS NULL OR to_regprocedure('ravdic_desktop_grant_private.authenticate_registered_access(text)') IS NULL OR to_regclass('ravdic_desktop_grant_private.devices') IS NULL OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ravdic_evoai_gateway' AND (rolcanlogin OR rolbypassrls OR rolsuper)) THEN RAISE EXCEPTION 'sync preflight drift'; END IF;
END $pre$;
CREATE SCHEMA ravdic_evoai_sync_v1;
REVOKE ALL ON SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_sync_v1.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','pilot')));
INSERT INTO ravdic_evoai_sync_v1.control VALUES(true,'disabled');
-- Independent, expiring sync eligibility. An account pilot alone cannot grant sync.
CREATE TABLE ravdic_evoai_sync_v1.pilot_subjects(
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,allowed_until timestamptz NOT NULL
);

CREATE TABLE ravdic_evoai_sync_v1.consent_config(
 subject_id uuid NOT NULL,device_id text NOT NULL,revision uuid NOT NULL DEFAULT gen_random_uuid(),
 last_idem text,last_request bytea,PRIMARY KEY(subject_id,device_id),
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE
);
CREATE TABLE ravdic_evoai_sync_v1.consent(
 subject_id uuid NOT NULL,device_id text NOT NULL,category text NOT NULL CHECK(category IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')),epoch uuid NOT NULL DEFAULT gen_random_uuid(),shared_allowed boolean NOT NULL DEFAULT false CHECK(NOT shared_allowed OR category IN('memory','knowledge')),
 PRIMARY KEY(subject_id,device_id,category),FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_evoai_sync_v1.consent_config(subject_id,device_id) ON DELETE CASCADE
);
CREATE TABLE ravdic_evoai_sync_v1.counter(subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,revision bigint NOT NULL CHECK(revision BETWEEN 0 AND 9007199254740991));
CREATE TABLE ravdic_evoai_sync_v1.records(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,category text NOT NULL CHECK(category IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')),owner text NOT NULL CHECK(owner IN('robot','waifu','shared')),record_id text NOT NULL CHECK(char_length(record_id) BETWEEN 1 AND 300 AND btrim(record_id)<>'' AND record_id!~'[[:cntrl:]]' AND(category NOT IN('profile','settings','emotion','personality') OR record_id='main')),
 event_id text NOT NULL,device_id text NOT NULL,digest text NOT NULL CHECK(digest~'^[a-f0-9]{64}$'),deleted boolean NOT NULL,wire text NOT NULL,tombstone_wire text NOT NULL CHECK(octet_length(tombstone_wire)<=4096),scope_shared boolean NOT NULL DEFAULT false CHECK(NOT scope_shared OR category IN('memory','knowledge')),
 base_revision bigint NOT NULL,revision bigint NOT NULL,PRIMARY KEY(subject_id,category,owner,record_id),UNIQUE(subject_id,revision),
 CHECK((category IN('profile','settings','room') AND owner='shared') OR(category='knowledge' AND owner IN('robot','waifu','shared')) OR(category NOT IN('profile','settings','room','knowledge') AND owner IN('robot','waifu'))),
 CHECK(category<>'knowledge' OR scope_shared=(owner='shared')),
 CHECK(octet_length(wire)<=12578816),CHECK(encode(sha256(convert_to(wire,'UTF8')),'hex')=digest)
);
CREATE UNIQUE INDEX sync_goal_single_identity ON ravdic_evoai_sync_v1.records(subject_id,owner,record_id) WHERE category IN('goals','reminders');
CREATE TABLE ravdic_evoai_sync_v1.receipts(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,event_id text NOT NULL,fingerprint bytea NOT NULL,digest text NOT NULL,revision bigint NOT NULL,
 PRIMARY KEY(subject_id,event_id)
);
DO $f$ DECLARE n text;BEGIN FOR n IN SELECT unnest(ARRAY['control','pilot_subjects','consent_config','consent','counter','records','receipts']) LOOP EXECUTE format('ALTER TABLE ravdic_evoai_sync_v1.%I ENABLE ROW LEVEL SECURITY',n);END LOOP;END $f$;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_sync_v1.enabled() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.control WHERE singleton AND mode='pilot');
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.subject_enabled(p_subject uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.pilot_subjects s WHERE s.subject_id=p_subject AND s.enabled AND s.allowed_until>statement_timestamp());
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.config_json(p_subject uuid,p_device text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('revision',(SELECT revision FROM ravdic_evoai_sync_v1.consent_config c WHERE c.subject_id=p_subject AND c.device_id=p_device),
 'epochs',coalesce((SELECT jsonb_object_agg(category,epoch) FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=p_subject AND c.device_id=p_device),'{}'::jsonb),
 'availableCategories',jsonb_build_array('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality'),
 'sharedCategories',coalesce((SELECT jsonb_agg(category ORDER BY category) FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=p_subject AND c.device_id=p_device AND c.shared_allowed),'[]'::jsonb));
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.identity(p_access text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('userId',x.subject_id,'deviceId',x.device_id) FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access) x WHERE ravdic_evoai_sync_v1.enabled() AND ravdic_evoai_sync_v1.subject_enabled(x.subject_id);
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.get_consent(p_access text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_sync_v1.config_json(x.subject_id,x.device_id));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.set_consent(p_access text,p_expected uuid,p_categories text[],p_shared text[],p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;cfg ravdic_evoai_sync_v1.consent_config%ROWTYPE;fp bytea;
BEGIN
 IF p_categories IS NULL OR cardinality(p_categories)>12 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')) OR cardinality(p_categories)<>(SELECT count(DISTINCT z) FROM unnest(p_categories) z) OR p_shared IS NULL OR cardinality(p_shared)>2 OR cardinality(p_shared)<>(SELECT count(DISTINCT z) FROM unnest(p_shared) z) OR EXISTS(SELECT 1 FROM unnest(p_shared) z WHERE z IS NULL OR z NOT IN('memory','knowledge') OR NOT(z=ANY(p_categories))) OR coalesce(p_key,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{15,95}$' THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 fp:=sha256(convert_to(jsonb_build_array(p_expected,p_categories,p_shared)::text,'UTF8'));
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
 INSERT INTO ravdic_evoai_sync_v1.consent AS c(subject_id,device_id,category,shared_allowed) SELECT x.subject_id,x.device_id,z,z=ANY(p_shared) FROM unnest(p_categories) z ON CONFLICT(subject_id,device_id,category) DO UPDATE SET shared_allowed=excluded.shared_allowed,epoch=gen_random_uuid() WHERE c.shared_allowed IS DISTINCT FROM excluded.shared_allowed;
 RETURN jsonb_build_object('status',200,'data',ravdic_evoai_sync_v1.config_json(x.subject_id,x.device_id));
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.shape(v jsonb,required text[],optional text[] DEFAULT ARRAY[]::text[]) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN jsonb_typeof(v)='object' THEN v?&required AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(v) k WHERE NOT(k=ANY(required||optional))) ELSE false END;
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.text_bound(v jsonb,minimum integer,maximum integer) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT coalesce(jsonb_typeof(v)='string' AND char_length(v#>>'{}') BETWEEN minimum AND maximum,false);
$f$;
CREATE FUNCTION ravdic_evoai_sync_v1.personality_profile(v jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $f$
DECLARE values_allowed text[]:=ARRAY['kindness','friendliness','care','patience','directness','confidence','independence','curiosity','initiative','calm','humor','sarcasm','irony','trolling','provocation','boldness','playfulness','darkHumor','jokeFrequency','teasing','emotion','expression','enthusiasm','empathy','encouragement','jealousy','ownEmotions','sociability','talkativeness','detail','brevity','formality','informality','questions','addressing','topics','continuation','profanity','colloquial','slang','speechEmotion','metaphors','emoji','unusual','ideas','projectInitiative','alternatives','disagreement','closeness','support','attention','trust','compliments'];
 rules_allowed text[]:=ARRAY['noProfanity','noEmoji','noAnglicisms','noRepeatedPhrases','honesty','noAutoAgree','correctMistakes','offerAlternatives','initiative','rememberStyle','noRepeatedJokes','notAlwaysJoking','seriousExplanations','noCrisisSarcasm','noDistressTrolling','roastThenHelp'];
BEGIN
 IF NOT ravdic_evoai_sync_v1.shape(v,ARRAY[]::text[],ARRAY['values','rules','explicit']) THEN RETURN false;END IF;
 IF v?'values' THEN IF jsonb_typeof(v->'values')<>'object' OR EXISTS(SELECT 1 FROM jsonb_each(v->'values') e WHERE NOT(e.key=ANY(values_allowed)) OR jsonb_typeof(e.value)<>'number' OR NOT (CASE WHEN e.value::text~'^[0-9]{1,3}$' THEN e.value::text::integer BETWEEN 0 AND 100 ELSE false END)) THEN RETURN false;END IF;END IF;
 IF v?'rules' THEN IF jsonb_typeof(v->'rules')<>'object' OR EXISTS(SELECT 1 FROM jsonb_each(v->'rules') e WHERE NOT(e.key=ANY(rules_allowed)) OR jsonb_typeof(e.value)<>'boolean') THEN RETURN false;END IF;END IF;
 IF v?'explicit' THEN IF jsonb_typeof(v->'explicit')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(v->'explicit') e WHERE jsonb_typeof(e)<>'string' OR NOT((e#>>'{}')=ANY(values_allowed))) THEN RETURN false;END IF;END IF;RETURN true;
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.valid_projection(p_category text,p_owner text,p_record text,v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $f$
DECLARE m jsonb;a jsonb;idx integer;BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
 IF p_category NOT IN('profile','settings','emotion','personality') AND (jsonb_typeof(v->'id') IS DISTINCT FROM 'string' OR v->>'id' IS DISTINCT FROM p_record) THEN RETURN false;END IF;
 IF v::text~*'(-----BEGIN .*PRIVATE KEY|Bearer[[:space:]]+[^[:space:]]+|(api[_ -]?key|password|пароль|secret|токен)[[:space:]]*[:=][[:space:]]*[^[:space:]]+|data:[^,[:space:]]+;base64,)' THEN RETURN false;END IF;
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
 ELSIF p_category='conversations' THEN
  IF NOT ravdic_evoai_sync_v1.shape(v,ARRAY['id','messages'],ARRAY['characterId','title','createdAt','updatedAt','manualTitle','titleRevision','mode']) OR jsonb_typeof(v->'messages')<>'array' OR (v?'characterId' AND v->>'characterId' IS DISTINCT FROM p_owner) THEN RETURN false;END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(v->'messages') LOOP
   IF NOT ravdic_evoai_sync_v1.shape(m,ARRAY['role','content'],ARRAY['characterId','chatId','id','createdAt','estimatedTime','attachmentManifest']) OR m->>'role' NOT IN('user','assistant') OR jsonb_typeof(m->'content')<>'string' OR (m?'characterId' AND m->>'characterId' IS DISTINCT FROM p_owner) OR (m?'chatId' AND m->>'chatId' IS DISTINCT FROM p_record) THEN RETURN false;END IF;
   IF m?'attachmentManifest' THEN
    a:=m->'attachmentManifest';
    IF NOT ravdic_evoai_sync_v1.shape(a,ARRAY['version','characterId','chatId','requestId','originalsAvailable','items']) OR a->'version' IS DISTINCT FROM '1'::jsonb OR a->'originalsAvailable' IS DISTINCT FROM 'false'::jsonb OR a->>'characterId' IS DISTINCT FROM p_owner OR a->>'chatId' IS DISTINCT FROM p_record OR a->>'requestId' IS DISTINCT FROM m->>'id' OR m->>'role'<>'user' OR jsonb_typeof(a->'items') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
    IF jsonb_array_length(a->'items') NOT BETWEEN 1 AND 4 OR EXISTS(SELECT 1 FROM jsonb_array_elements(a->'items') e WHERE NOT ravdic_evoai_sync_v1.shape(e,ARRAY['id','name','type','size','parseStatus']) OR e->>'id'!~*'^upload_[a-z0-9_]{1,100}$' OR NOT ravdic_evoai_sync_v1.text_bound(e->'name',1,255) OR (position('/' in e->>'name')>0 OR position(chr(92) in e->>'name')>0 OR e->>'name'~'[[:cntrl:]]') OR jsonb_typeof(e->'size')<>'number' OR NOT (CASE WHEN e->>'size'~'^[0-9]{1,8}$' THEN (e->>'size')::bigint BETWEEN 0 AND 12582912 ELSE false END) OR NOT ((e->>'type' IN('image/png','image/jpeg','image/webp','image/gif') AND e->>'parseStatus'='image_ready') OR(e->>'type'='text/plain' AND e->>'parseStatus'='text_ready') OR(e->>'type' IN('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') AND e->>'parseStatus'='document_text_extracted'))) THEN RETURN false;END IF;
    IF (SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(a->'items') e)<>jsonb_array_length(a->'items') OR (SELECT sum((e->>'size')::bigint) FROM jsonb_array_elements(a->'items') e)>12582912 THEN RETURN false;END IF;
   END IF;
  END LOOP;RETURN true;
 ELSIF p_category='history' THEN
  RETURN (ravdic_evoai_sync_v1.shape(v,ARRAY['id','characterId','type','title','description','createdAt'],ARRAY['important','origin','chatId','projectId','sourceKey']) AND v->>'characterId'=p_owner AND v->>'type' IN('conversation','event','action','project','milestone','personal') AND jsonb_typeof(v->'title')='string' AND jsonb_typeof(v->'description')='string' AND jsonb_typeof(v->'createdAt')='number') IS TRUE;
 ELSIF p_category='memory' THEN
  RETURN (ravdic_evoai_sync_v1.shape(v,ARRAY['id','characterId','category','title','content','key','createdAt','updatedAt','status'],ARRAY['scope','entityIds','relatedIds','source','confidence','pinned','origin','confirmation','evidence','sourceAt','chatId','historyId','messageIndex','sourceMessageId','state','collisionReason','conflictTargetIds','targetId','targetSnapshot','profileChange','replacesId','supersededBy','supersedes','archivedAt','archivedOriginalId','archiveReason','manualEditedAt','revisionKind']) AND v->>'characterId'=p_owner AND v->>'category' IN('user','project','agreement','preference','knowledge','relationship','people','event') AND ravdic_evoai_sync_v1.text_bound(v->'id',1,200) AND ravdic_evoai_sync_v1.text_bound(v->'title',0,500) AND ravdic_evoai_sync_v1.text_bound(v->'content',0,20000) AND jsonb_typeof(v->'key')='string' AND jsonb_typeof(v->'createdAt')='number' AND jsonb_typeof(v->'updatedAt')='number' AND v->>'status' IN('pending','confirmed') AND (NOT(v?'scope') OR v->>'scope' IN('private','shared'))) IS TRUE;
 ELSIF p_category='knowledge' THEN
  RETURN (ravdic_evoai_sync_v1.shape(v,ARRAY['id','owner','access','category','key','value','confirmed','links','importance'],ARRAY['source','created','updated','confidence','expires']) AND v->>'owner' IN('robot','waifu') AND ((p_owner='shared' AND v->>'access'='shared') OR(p_owner=v->>'owner' AND v->>'access'='private')) AND v->>'category' IN('short','long','episode','semantic','user','project','task','preference','procedure','error','interaction') AND ravdic_evoai_sync_v1.text_bound(v->'id',1,128) AND ravdic_evoai_sync_v1.text_bound(v->'key',1,100) AND ravdic_evoai_sync_v1.text_bound(v->'value',1,800) AND jsonb_typeof(v->'confirmed')='boolean' AND jsonb_typeof(v->'links')='array' AND v->'importance' IN('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb,'5'::jsonb)) IS TRUE;
 ELSIF p_category IN('goals','reminders') THEN
  IF NOT ravdic_evoai_sync_v1.shape(v,ARRAY['id','owner','kind','title','deps','progress','status','history'],ARRAY['source','parent','due','priority','created','updated','reason']) OR v->>'owner' IS DISTINCT FROM p_owner OR NOT ((p_category='goals' AND v->>'kind' IN('task','long','review')) OR (p_category='reminders' AND v->>'kind'='reminder')) OR NOT ravdic_evoai_sync_v1.text_bound(v->'title',1,180) OR jsonb_typeof(v->'deps')<>'array' OR jsonb_typeof(v->'history')<>'array' OR NOT (CASE WHEN v->>'progress'~'^[0-9]{1,3}$' THEN (v->>'progress')::integer BETWEEN 0 AND 100 ELSE false END) OR v->>'status' NOT IN('Proposed','Approved','Pending','In progress','Paused','Blocked','Completed','Failed','Cancelled') THEN RETURN false;END IF;
  RETURN (jsonb_array_length(v->'deps')<=12 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'deps') e WHERE jsonb_typeof(e)<>'string' OR e#>>'{}'!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$')) IS TRUE;
 ELSIF p_category='experience' THEN
  RETURN (ravdic_evoai_sync_v1.shape(v,ARRAY['id','owner','tool','next','count'],ARRAY['workspace','at','type','confidence','verified','achieved','result','error','needsUser','sequence','goalId']) AND v->>'owner'=p_owner AND ravdic_evoai_sync_v1.text_bound(v->'tool',1,120) AND ravdic_evoai_sync_v1.text_bound(v->'next',1,500) AND jsonb_typeof(v->'count')='number' AND CASE WHEN v->>'count'~'^[0-9]{1,16}$' THEN (v->>'count')::bigint<=9007199254740991 ELSE false END AND (NOT(v?'workspace') OR v->'workspace'='null'::jsonb)) IS TRUE;
 ELSIF p_category='room' THEN
  IF NOT ravdic_evoai_sync_v1.shape(v,ARRAY['id','question','answers'],ARRAY['debate','at']) OR NOT ravdic_evoai_sync_v1.text_bound(v->'question',1,2000) OR jsonb_typeof(v->'answers')<>'array' THEN RETURN false;END IF;
  IF jsonb_array_length(v->'answers')<>2 THEN RETURN false;END IF;
  RETURN (ravdic_evoai_sync_v1.shape(v->'answers'->0,ARRAY['owner','text']) AND ravdic_evoai_sync_v1.shape(v->'answers'->1,ARRAY['owner','text']) AND v->'answers'->0->>'owner'='robot' AND v->'answers'->1->>'owner'='waifu' AND ravdic_evoai_sync_v1.text_bound(v->'answers'->0->'text',1,16000) AND ravdic_evoai_sync_v1.text_bound(v->'answers'->1->'text',1,16000)) IS TRUE;
 ELSIF p_category='personality' THEN
  IF NOT ravdic_evoai_sync_v1.shape(v,ARRAY['version','characterId','revision','profile','presets']) OR v->'version' IS DISTINCT FROM '1'::jsonb OR v->>'characterId' IS DISTINCT FROM p_owner OR jsonb_typeof(v->'revision')<>'number' OR NOT ravdic_evoai_sync_v1.personality_profile(v->'profile') OR jsonb_typeof(v->'presets')<>'array' THEN RETURN false;END IF;
  RETURN (NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'presets') p WHERE NOT ravdic_evoai_sync_v1.shape(p,ARRAY['id','name','profile']) OR NOT ravdic_evoai_sync_v1.text_bound(p->'name',1,60) OR NOT ravdic_evoai_sync_v1.personality_profile(p->'profile'))) IS TRUE;
 END IF;RETURN false;
END $f$;
CREATE FUNCTION ravdic_evoai_sync_v1.push(p_access text,p_items jsonb,p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;i jsonb;w jsonb;v jsonb;r ravdic_evoai_sync_v1.receipts%ROWTYPE;old ravdic_evoai_sync_v1.records%ROWTYPE;fp bytea;new_rev bigint;out_items jsonb:='[]';expected_key text;shared_scope boolean;shared_permitted boolean;
BEGIN
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR octet_length(p_items::text)>25165824 THEN RETURN jsonb_build_object('status',400);END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 25 OR coalesce(p_key,'')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 BEGIN
 SELECT encode(sha256(convert_to('['||string_agg(to_jsonb(e.value->>'eventId')::text,',' ORDER BY e.ordinality)||']','UTF8')),'hex') INTO expected_key FROM jsonb_array_elements(p_items) WITH ORDINALITY e;
 IF expected_key IS DISTINCT FROM p_key OR (SELECT count(DISTINCT value->>'eventId') FROM jsonb_array_elements(p_items))<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'batch' USING ERRCODE='22023';END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(i) IS DISTINCT FROM 'object' OR NOT(i?&ARRAY['eventId','owner','category','recordId','digest','deleted','deviceId','baseRevision','consentEpoch','wire','tombstoneWire']) OR (SELECT count(*) FROM jsonb_object_keys(i))<>11
  OR EXISTS(SELECT 1 FROM jsonb_each(i) e WHERE e.key NOT IN('deleted','baseRevision') AND jsonb_typeof(e.value)<>'string')
  OR i->>'eventId'!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' OR i->>'eventId' IN('constructor','prototype') OR i->>'category' NOT IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality') OR NOT ((i->>'category' IN('profile','settings','room') AND i->>'owner'='shared') OR(i->>'category'='knowledge' AND i->>'owner' IN('robot','waifu','shared')) OR(i->>'category' NOT IN('profile','settings','room','knowledge') AND i->>'owner' IN('robot','waifu'))) OR char_length(i->>'recordId') NOT BETWEEN 1 AND 300 OR btrim(i->>'recordId')='' OR i->>'recordId'~'[[:cntrl:]]' OR (i->>'category' IN('profile','settings','emotion','personality') AND i->>'recordId'<>'main') OR i->>'deviceId'<>x.device_id
  OR jsonb_typeof(i->'deleted')<>'boolean' OR jsonb_typeof(i->'baseRevision')<>'number' OR i->>'baseRevision'!~'^[0-9]{1,16}$' OR (i->>'baseRevision')::bigint>9007199254740991
  OR i->>'digest'!~'^[a-f0-9]{64}$' OR i->>'consentEpoch'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR octet_length(i->>'wire')>12578816 OR octet_length(i->>'tombstoneWire')>4096
  OR encode(sha256(convert_to(i->>'wire','UTF8')),'hex')<>i->>'digest' THEN RAISE EXCEPTION 'wire' USING ERRCODE='22023';END IF;
  w:=(i->>'wire')::jsonb;IF jsonb_typeof(w)<>'array' OR jsonb_array_length(w)<>7 THEN RAISE EXCEPTION 'wire' USING ERRCODE='22023';END IF;v:=w->6;
  IF w IS DISTINCT FROM jsonb_build_array('evoai',x.subject_id::text,i->>'category',i->>'owner',i->>'recordId',(i->>'deleted')::boolean,v) OR (i->>'tombstoneWire')::jsonb IS DISTINCT FROM jsonb_build_array('evoai',x.subject_id::text,i->>'category',i->>'owner',i->>'recordId',true,NULL::jsonb) THEN RAISE EXCEPTION 'wire identity' USING ERRCODE='22023';END IF;
  IF (i->>'deleted')::boolean THEN IF v IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'tombstone' USING ERRCODE='22023';END IF;
  ELSE
   IF NOT ravdic_evoai_sync_v1.valid_projection(i->>'category',i->>'owner',i->>'recordId',v) THEN RAISE EXCEPTION 'projection' USING ERRCODE='22023';END IF;
  END IF;
  SELECT c.shared_allowed INTO shared_permitted FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.category=i->>'category' AND c.epoch=(i->>'consentEpoch')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'consent epoch' USING ERRCODE='42501';END IF;
  SELECT * INTO old FROM ravdic_evoai_sync_v1.records q WHERE q.subject_id=x.subject_id AND q.category=i->>'category' AND q.owner=i->>'owner' AND q.record_id=i->>'recordId';
  shared_scope:=((i->>'category'='knowledge' AND i->>'owner'='shared') OR (i->>'category'='memory' AND CASE WHEN(i->>'deleted')::boolean THEN coalesce(old.scope_shared,false) ELSE coalesce(v->>'scope'='shared',false) END));
  IF (shared_scope OR coalesce(old.scope_shared,false)) AND NOT shared_permitted THEN RAISE EXCEPTION 'separate shared consent' USING ERRCODE='42501';END IF;
  IF old.revision IS NOT NULL AND old.scope_shared IS DISTINCT FROM shared_scope THEN RAISE EXCEPTION 'scope change requires explicit deletion/new identity' USING ERRCODE='23505';END IF;
  fp:=sha256(convert_to(i::text,'UTF8'));
  SELECT * INTO r FROM ravdic_evoai_sync_v1.receipts q WHERE q.subject_id=x.subject_id AND q.event_id=i->>'eventId';
  IF FOUND THEN
   IF r.fingerprint<>fp THEN RAISE EXCEPTION 'replay' USING ERRCODE='23505';END IF;
   out_items:=out_items||jsonb_build_array(jsonb_build_object('eventId',r.event_id,'digest',r.digest,'revision',r.revision));CONTINUE;
  END IF;
  IF coalesce(old.revision,0)<>(i->>'baseRevision')::bigint OR coalesce(old.deleted,false) THEN RAISE EXCEPTION 'CAS or permanent tombstone' USING ERRCODE='23505';END IF;
  INSERT INTO ravdic_evoai_sync_v1.counter AS c VALUES(x.subject_id,1) ON CONFLICT(subject_id) DO UPDATE SET revision=c.revision+1 RETURNING revision INTO new_rev;
  INSERT INTO ravdic_evoai_sync_v1.records VALUES(x.subject_id,i->>'category',i->>'owner',i->>'recordId',i->>'eventId',x.device_id,i->>'digest',(i->>'deleted')::boolean,i->>'wire',i->>'tombstoneWire',shared_scope,(i->>'baseRevision')::bigint,new_rev)
  ON CONFLICT(subject_id,category,owner,record_id) DO UPDATE SET event_id=excluded.event_id,device_id=excluded.device_id,digest=excluded.digest,deleted=excluded.deleted,wire=excluded.wire,tombstone_wire=excluded.tombstone_wire,scope_shared=excluded.scope_shared,base_revision=excluded.base_revision,revision=excluded.revision;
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
 IF p_categories IS NULL OR cardinality(p_categories) NOT BETWEEN 1 AND 12 OR EXISTS(SELECT 1 FROM unnest(p_categories) z WHERE z IS NULL OR z NOT IN('profile','settings','conversations','history','memory','knowledge','emotion','goals','reminders','experience','room','personality')) OR cardinality(p_categories)<>(SELECT count(DISTINCT z) FROM unnest(p_categories) z) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_position IS NULL OR p_position NOT BETWEEN 0 AND 9007199254740991 OR (p_scope IS NULL AND p_position<>0) THEN RETURN jsonb_build_object('status',400);END IF;
 IF NOT ravdic_evoai_sync_v1.enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF NOT ravdic_evoai_sync_v1.subject_enabled(x.subject_id) THEN RETURN jsonb_build_object('status',403);END IF;
 SELECT coalesce(array_agg(c.epoch ORDER BY c.category),'{}') INTO epochs FROM ravdic_evoai_sync_v1.consent c WHERE c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.category=ANY(p_categories);
 IF cardinality(epochs)<>cardinality(p_categories) THEN RETURN jsonb_build_object('status',403);END IF;
 scope:=encode(sha256(convert_to(jsonb_build_array('evoai',x.subject_id,x.device_id,p_categories,epochs)::text,'UTF8')),'hex');
 SELECT revision INTO total FROM ravdic_evoai_sync_v1.counter WHERE subject_id=x.subject_id;total:=coalesce(total,0);
 IF (p_scope IS NOT NULL AND p_scope<>scope) OR p_position>total THEN RETURN jsonb_build_object('status',409);END IF;
 SELECT coalesce(jsonb_agg(q.item ORDER BY q.revision),'[]'),coalesce(max(q.revision),p_position) INTO items,newpos FROM(
  SELECT a.revision,jsonb_build_object('userId',a.subject_id,'owner',a.owner,'category',a.category,'recordId',a.record_id,'eventId',a.event_id,'digest',a.digest,'deviceId',a.device_id,'baseRevision',a.base_revision,'revision',a.revision,'deleted',a.deleted,'wire',a.wire) AS item
  FROM (SELECT z.*,sum(octet_length(z.wire)+2048) OVER(ORDER BY z.revision) AS page_bytes FROM(SELECT a.* FROM ravdic_evoai_sync_v1.records a JOIN ravdic_evoai_sync_v1.consent c ON c.subject_id=a.subject_id AND c.device_id=x.device_id AND c.category=a.category WHERE a.subject_id=x.subject_id AND a.category=ANY(p_categories) AND a.revision>p_position AND (NOT a.scope_shared OR c.shared_allowed) ORDER BY a.revision LIMIT p_limit) z) a WHERE a.page_bytes<=12582912) q;
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.records a JOIN ravdic_evoai_sync_v1.consent c ON c.subject_id=a.subject_id AND c.device_id=x.device_id AND c.category=a.category WHERE a.subject_id=x.subject_id AND a.category=ANY(p_categories) AND a.revision>newpos AND (NOT a.scope_shared OR c.shared_allowed)) INTO more;
 IF NOT more THEN newpos:=total;END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('scope',scope,'position',newpos,'more',more,'items',items));
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_sync_v1 FROM PUBLIC,anon,authenticated,service_role;

GRANT USAGE ON SCHEMA ravdic_evoai_sync_v1 TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_sync_v1.identity(text),ravdic_evoai_sync_v1.get_consent(text),ravdic_evoai_sync_v1.set_consent(text,uuid,text[],text[],text),ravdic_evoai_sync_v1.push(text,jsonb,text),ravdic_evoai_sync_v1.pull(text,text[],text,bigint,integer) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_function_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.subject_enabled(uuid)','EXECUTE') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.pilot_subjects','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.pilot_subjects','UPDATE') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','UPDATE') OR has_function_privilege('authenticated','ravdic_evoai_sync_v1.push(text,jsonb,text)','EXECUTE') OR has_function_privilege('anon','ravdic_evoai_sync_v1.pull(text,text[],text,bigint,integer)','EXECUTE') THEN RAISE EXCEPTION 'sync privilege drift';END IF;
END $f$;

DO $post$ DECLARE n text; r text; f record; BEGIN
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_sync_v1' AND c.relkind='r')<>7 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ravdic_evoai_sync_v1' AND c.relkind='r' AND NOT c.relrowsecurity) OR (SELECT count(*) FROM ravdic_evoai_sync_v1.control WHERE singleton AND mode='disabled')<>1 OR ravdic_evoai_sync_v1.enabled() THEN RAISE EXCEPTION 'sync schema gate drift';END IF;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_sync_v1.pilot_subjects UNION ALL SELECT 1 FROM ravdic_evoai_sync_v1.consent_config UNION ALL SELECT 1 FROM ravdic_evoai_sync_v1.consent UNION ALL SELECT 1 FROM ravdic_evoai_sync_v1.counter UNION ALL SELECT 1 FROM ravdic_evoai_sync_v1.records UNION ALL SELECT 1 FROM ravdic_evoai_sync_v1.receipts) THEN RAISE EXCEPTION 'unexpected sync data';END IF;
 FOR r IN SELECT unnest(ARRAY['anon','authenticated','service_role','ravdic_evoai_gateway']) LOOP
 IF r<>'ravdic_evoai_gateway' AND has_schema_privilege(r,'ravdic_evoai_sync_v1','USAGE') THEN RAISE EXCEPTION 'unexpected schema grant'; END IF;
 FOR n IN SELECT unnest(ARRAY['control','pilot_subjects','consent_config','consent','counter','records','receipts']) LOOP
 IF has_table_privilege(r,'ravdic_evoai_sync_v1.'||n,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'unexpected direct table grant'; END IF;
 END LOOP;
 FOR f IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ravdic_evoai_sync_v1' LOOP
 IF has_function_privilege(r,f.oid,'EXECUTE') IS DISTINCT FROM (r='ravdic_evoai_gateway' AND f.proname IN('identity','get_consent','set_consent','push','pull')) THEN RAISE EXCEPTION 'unexpected function grant'; END IF;
 END LOOP;
 END LOOP;
END $post$;
COMMIT;
