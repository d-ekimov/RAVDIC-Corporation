-- Isolated durable event delivery rehearsal. Synthetic projections only, disabled by default.
-- No actual cloud agent, provider call or external notification is performed.
BEGIN;
CREATE SCHEMA ravdic_evoai_events_private;
REVOKE ALL ON SCHEMA ravdic_evoai_events_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_events_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_events_private.control VALUES(true,'disabled');
CREATE TABLE ravdic_evoai_events_private.event_counter(subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,current_revision bigint NOT NULL CHECK(current_revision BETWEEN 0 AND 9007199254740991));
CREATE TABLE ravdic_evoai_events_private.events(
 subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,event_id text NOT NULL CHECK(event_id~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 owner text NOT NULL CHECK(owner IN('robot','waifu')),event_type text NOT NULL CHECK(event_type IN('message','state','result','reminder','memory','goal')),
 payload jsonb NOT NULL,revision bigint NOT NULL,created_at timestamptz NOT NULL DEFAULT statement_timestamp(),expires_at timestamptz NOT NULL,
 PRIMARY KEY(subject_id,event_id),UNIQUE(subject_id,revision),CHECK(expires_at>created_at AND expires_at<=created_at+interval '1 day')
);
CREATE TABLE ravdic_evoai_events_private.delivery(
 subject_id uuid NOT NULL,device_id text NOT NULL,event_id text NOT NULL,
 first_delivered_at timestamptz NOT NULL DEFAULT statement_timestamp(),acked_at timestamptz,
 PRIMARY KEY(subject_id,device_id,event_id),
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE,
 FOREIGN KEY(subject_id,event_id) REFERENCES ravdic_evoai_events_private.events(subject_id,event_id) ON DELETE CASCADE
);
CREATE TABLE ravdic_evoai_events_private.poll_cursor(
 cursor_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subject_id uuid NOT NULL,device_id text NOT NULL,
 expires_at timestamptz NOT NULL,
 FOREIGN KEY(subject_id,device_id) REFERENCES ravdic_desktop_grant_private.devices(subject_id,device_id) ON DELETE CASCADE
);
ALTER TABLE ravdic_evoai_events_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_events_private.event_counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_events_private.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_events_private.delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_events_private.poll_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_events_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_evoai_events_private.fixture_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_events_private.control WHERE singleton AND mode='fixture');
$f$;
CREATE FUNCTION ravdic_evoai_events_private.fixture_payload(p jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' THEN false
 ELSE (p?'fixture' AND (SELECT count(*) FROM jsonb_object_keys(p))=1 AND jsonb_typeof(p->'fixture')='string' AND p->>'fixture'~'^synthetic-[A-Za-z0-9_-]{1,64}$') IS TRUE END;
$f$;
-- Private producer fixture; the account gateway and desktop may never mint cloud-agent events.
CREATE FUNCTION ravdic_evoai_events_private.publish_fixture(p_subject uuid,p_event text,p_owner text,p_type text,p_payload jsonb,p_expires timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE old ravdic_evoai_events_private.events%ROWTYPE;newrev bigint;BEGIN
 IF NOT ravdic_evoai_events_private.fixture_enabled() OR p_subject IS NULL OR coalesce(p_event,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'
 OR coalesce(p_owner,'') NOT IN('robot','waifu') OR coalesce(p_type,'') NOT IN('message','state','result','reminder','memory','goal')
 OR NOT ravdic_evoai_events_private.fixture_payload(p_payload) OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '1 day'
 OR public.ravdic_user_has_product_access(p_subject,'evoai') IS DISTINCT FROM true THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 SELECT * INTO old FROM ravdic_evoai_events_private.events e WHERE e.subject_id=p_subject AND e.event_id=p_event;
 IF FOUND THEN RETURN old.owner=p_owner AND old.event_type=p_type AND old.payload=p_payload;END IF;
 INSERT INTO ravdic_evoai_events_private.event_counter AS c(subject_id,current_revision) VALUES(p_subject,1)
 ON CONFLICT(subject_id) DO UPDATE SET current_revision=c.current_revision+1 RETURNING current_revision INTO newrev;
 INSERT INTO ravdic_evoai_events_private.events(subject_id,event_id,owner,event_type,payload,revision,expires_at) VALUES(p_subject,p_event,p_owner,p_type,p_payload,newrev,p_expires);
 RETURN true;
END $f$;
-- Cursor is a scope-bound poll receipt, not a way to skip unacknowledged events.
-- Provisional policy: eligible devices receive unexpired events published after registration.
CREATE FUNCTION ravdic_evoai_events_private.pull_fixture(p_access text,p_cursor text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;d ravdic_desktop_grant_private.devices%ROWTYPE;items jsonb;more boolean;cid uuid;BEGIN
 IF NOT ravdic_evoai_events_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT * INTO d FROM ravdic_desktop_grant_private.devices z WHERE z.subject_id=x.subject_id AND z.device_id=x.device_id AND z.revoked_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 IF p_cursor IS NOT NULL THEN
  IF p_cursor!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN jsonb_build_object('status',400);END IF;
  IF NOT EXISTS(SELECT 1 FROM ravdic_evoai_events_private.poll_cursor c WHERE c.cursor_id=p_cursor::uuid AND c.subject_id=x.subject_id AND c.device_id=x.device_id AND c.expires_at>statement_timestamp()) THEN RETURN jsonb_build_object('status',409);END IF;
 END IF;
 WITH eligible AS MATERIALIZED(SELECT e.* FROM ravdic_evoai_events_private.events e
  WHERE e.subject_id=x.subject_id AND e.created_at>=d.registered_at AND e.expires_at>statement_timestamp()
  AND NOT EXISTS(SELECT 1 FROM ravdic_evoai_events_private.delivery z WHERE z.subject_id=e.subject_id AND z.event_id=e.event_id AND z.device_id=x.device_id AND z.acked_at IS NOT NULL)
  ORDER BY e.revision LIMIT 51),
 page AS MATERIALIZED(SELECT * FROM eligible ORDER BY revision LIMIT 50),
 mark_delivery AS(INSERT INTO ravdic_evoai_events_private.delivery(subject_id,device_id,event_id)
  SELECT subject_id,x.device_id,event_id FROM page ON CONFLICT DO NOTHING RETURNING event_id)
 SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('version',1,'product','evoai','userId',p.subject_id,'eventId',p.event_id,'owner',p.owner,'type',p.event_type,'payload',p.payload) ORDER BY p.revision) FROM page p),'[]'),
 (SELECT count(*)>50 FROM eligible) INTO items,more;
 INSERT INTO ravdic_evoai_events_private.poll_cursor(subject_id,device_id,expires_at) VALUES(x.subject_id,x.device_id,statement_timestamp()+interval '1 hour') RETURNING cursor_id INTO cid;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('cursor',cid,'more',more,'items',items));
END $f$;
CREATE FUNCTION ravdic_evoai_events_private.ack_fixture(p_access text,p_event text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;BEGIN
 IF NOT ravdic_evoai_events_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 IF coalesce(p_event,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' THEN RETURN jsonb_build_object('status',400);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(x.subject_id::text,0));
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 UPDATE ravdic_evoai_events_private.delivery z SET acked_at=coalesce(acked_at,statement_timestamp()) WHERE z.subject_id=x.subject_id AND z.device_id=x.device_id AND z.event_id=p_event
 AND EXISTS(SELECT 1 FROM ravdic_evoai_events_private.events e WHERE e.subject_id=x.subject_id AND e.event_id=p_event AND e.expires_at>statement_timestamp());
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('accepted',true));
END $f$;
-- Purge only expired rows in bounded batches. Event expiry cascades delivery marks.
CREATE FUNCTION ravdic_evoai_events_private.prune(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_evoai_events_private.events e WHERE(e.subject_id,e.event_id) IN(SELECT z.subject_id,z.event_id FROM ravdic_evoai_events_private.events z WHERE z.expires_at<=statement_timestamp() ORDER BY z.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;
 DELETE FROM ravdic_evoai_events_private.poll_cursor c WHERE c.cursor_id IN(SELECT z.cursor_id FROM ravdic_evoai_events_private.poll_cursor z WHERE z.expires_at<=statement_timestamp() ORDER BY z.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED);
 RETURN n;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_events_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
