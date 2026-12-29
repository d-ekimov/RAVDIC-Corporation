-- Isolated explicit entitlement policy rehearsal. No prices, payment, auto-grants,
-- or changes to local application access. Disabled by default.
BEGIN;
CREATE SCHEMA ravdic_evoai_entitlement_private;
REVOKE ALL ON SCHEMA ravdic_evoai_entitlement_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_evoai_entitlement_private.control(singleton boolean PRIMARY KEY CHECK(singleton),mode text NOT NULL CHECK(mode IN('disabled','fixture')));
INSERT INTO ravdic_evoai_entitlement_private.control VALUES(true,'disabled');
CREATE SEQUENCE ravdic_evoai_entitlement_private.revision_seq AS bigint MINVALUE 1 MAXVALUE 9007199254740991 NO CYCLE;
CREATE TABLE ravdic_evoai_entitlement_private.plan_policies(
 policy_id uuid PRIMARY KEY,plan_key text NOT NULL CHECK(plan_key~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 policy_revision bigint NOT NULL UNIQUE DEFAULT nextval('ravdic_evoai_entitlement_private.revision_seq'::regclass),
 effective_from timestamptz NOT NULL,published boolean NOT NULL DEFAULT false
);
CREATE TABLE ravdic_evoai_entitlement_private.plan_features(
 policy_id uuid NOT NULL REFERENCES ravdic_evoai_entitlement_private.plan_policies(policy_id) ON DELETE CASCADE,
 feature_key text NOT NULL CHECK(feature_key~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),limits jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(limits)='object' AND octet_length(limits::text)<=4096),
 PRIMARY KEY(policy_id,feature_key)
);
ALTER TABLE ravdic_desktop_grant_private.profile_plan_assignments ADD COLUMN policy_id uuid REFERENCES ravdic_evoai_entitlement_private.plan_policies(policy_id),ADD COLUMN cancelled_at timestamptz;
CREATE TABLE ravdic_evoai_entitlement_private.grants(
 entitlement_id uuid PRIMARY KEY,subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 product_key text NOT NULL DEFAULT 'evoai' CHECK(product_key='evoai'),feature_key text NOT NULL CHECK(feature_key~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$'),
 source text NOT NULL CHECK(source IN('subscription','individual','trial','experimental','promotion')),
 source_ref text NOT NULL CHECK(char_length(source_ref) BETWEEN 1 AND 96),policy_id uuid REFERENCES ravdic_evoai_entitlement_private.plan_policies(policy_id),
 active_from timestamptz NOT NULL,active_until timestamptz,revoked_at timestamptz,
 limits jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(limits)='object' AND octet_length(limits::text)<=4096),
 CHECK(active_until IS NULL OR active_until>active_from),CHECK(source<>'subscription' OR policy_id IS NOT NULL)
);
CREATE TABLE ravdic_evoai_entitlement_private.subject_revision(subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,revision bigint NOT NULL);
ALTER TABLE ravdic_evoai_entitlement_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_entitlement_private.plan_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_entitlement_private.plan_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_entitlement_private.grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE ravdic_evoai_entitlement_private.subject_revision ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_evoai_entitlement_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
REVOKE ALL ON SEQUENCE ravdic_evoai_entitlement_private.revision_seq FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
INSERT INTO ravdic_evoai_entitlement_private.subject_revision SELECT subject_id,nextval('ravdic_evoai_entitlement_private.revision_seq'::regclass) FROM ravdic_desktop_grant_private.profile_plan_assignments;
CREATE FUNCTION ravdic_evoai_entitlement_private.policy_revision_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN
 IF TG_OP='DELETE' THEN IF OLD.published THEN RAISE EXCEPTION 'Published policy immutable';END IF;RETURN OLD;END IF;
 IF OLD.published THEN RAISE EXCEPTION 'Published policy immutable';END IF;
 NEW.policy_revision:=nextval('ravdic_evoai_entitlement_private.revision_seq'::regclass);RETURN NEW;
END $f$;
CREATE TRIGGER immutable_plan_policy BEFORE UPDATE OR DELETE ON ravdic_evoai_entitlement_private.plan_policies FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_entitlement_private.policy_revision_guard();
CREATE FUNCTION ravdic_evoai_entitlement_private.policy_feature_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE p uuid;BEGIN
 p:=CASE WHEN TG_OP='DELETE' THEN OLD.policy_id ELSE NEW.policy_id END;
 IF EXISTS(SELECT 1 FROM ravdic_evoai_entitlement_private.plan_policies q WHERE q.policy_id=p AND q.published) OR (TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM ravdic_evoai_entitlement_private.plan_policies q WHERE q.policy_id=OLD.policy_id AND q.published)) THEN RAISE EXCEPTION 'Published features immutable';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $f$;
CREATE TRIGGER immutable_plan_features BEFORE INSERT OR UPDATE OR DELETE ON ravdic_evoai_entitlement_private.plan_features FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_entitlement_private.policy_feature_guard();
CREATE FUNCTION ravdic_evoai_entitlement_private.bump_subject_revision() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE u uuid;BEGIN
 IF TG_OP='UPDATE' AND NEW.subject_id IS DISTINCT FROM OLD.subject_id THEN RAISE EXCEPTION 'Entitlement owner immutable';END IF;
 u:=CASE WHEN TG_OP='DELETE' THEN OLD.subject_id ELSE NEW.subject_id END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=u) THEN
 INSERT INTO ravdic_evoai_entitlement_private.subject_revision VALUES(u,nextval('ravdic_evoai_entitlement_private.revision_seq'::regclass))
 ON CONFLICT(subject_id) DO UPDATE SET revision=excluded.revision;
 END IF;
 RETURN NULL;
END $f$;
CREATE TRIGGER assignment_entitlement_revision AFTER INSERT OR UPDATE OR DELETE ON ravdic_desktop_grant_private.profile_plan_assignments FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_entitlement_private.bump_subject_revision();
CREATE TRIGGER grant_entitlement_revision AFTER INSERT OR UPDATE OR DELETE ON ravdic_evoai_entitlement_private.grants FOR EACH ROW EXECUTE FUNCTION ravdic_evoai_entitlement_private.bump_subject_revision();
CREATE FUNCTION ravdic_evoai_entitlement_private.fixture_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_evoai_entitlement_private.control WHERE singleton AND mode='fixture');
$f$;
CREATE FUNCTION ravdic_evoai_entitlement_private.effective_grants(p_subject uuid)
RETURNS TABLE(feature_key text,expires_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT g.feature_key,CASE WHEN g.source='subscription' THEN least(g.active_until,a.active_until) ELSE g.active_until END
 FROM ravdic_evoai_entitlement_private.grants g
 LEFT JOIN ravdic_desktop_grant_private.profile_plan_assignments a ON a.subject_id=g.subject_id AND a.policy_id=g.policy_id
 LEFT JOIN ravdic_evoai_entitlement_private.plan_policies p ON p.policy_id=g.policy_id
 WHERE ravdic_evoai_entitlement_private.fixture_enabled() AND public.ravdic_user_has_product_access(p_subject,'evoai') IS TRUE AND g.subject_id=p_subject AND g.revoked_at IS NULL
 AND g.active_from<=statement_timestamp() AND(g.active_until IS NULL OR g.active_until>statement_timestamp())
 AND(g.source<>'subscription' OR(a.enabled AND a.cancelled_at IS NULL AND a.active_from<=statement_timestamp() AND(a.active_until IS NULL OR a.active_until>statement_timestamp())
 AND p.published AND p.effective_from<=statement_timestamp() AND p.plan_key=a.plan_key
 AND EXISTS(SELECT 1 FROM ravdic_evoai_entitlement_private.plan_features f WHERE f.policy_id=p.policy_id AND f.feature_key=g.feature_key)));
$f$;
CREATE FUNCTION ravdic_evoai_entitlement_private.read_entitlements(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;features jsonb;until_at timestamptz;rev bigint;plans jsonb;BEGIN
 IF NOT ravdic_evoai_entitlement_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT coalesce(jsonb_agg(DISTINCT g.feature_key ORDER BY g.feature_key),'[]'),least(coalesce(min(g.expires_at),statement_timestamp()+interval '5 minutes'),statement_timestamp()+interval '5 minutes') INTO features,until_at FROM ravdic_evoai_entitlement_private.effective_grants(x.subject_id) g;
 IF jsonb_array_length(features)>200 THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT greatest(coalesce((SELECT r.revision FROM ravdic_evoai_entitlement_private.subject_revision r WHERE r.subject_id=x.subject_id),0),
 coalesce((SELECT max(p.policy_revision) FROM ravdic_evoai_entitlement_private.plan_policies p WHERE p.published AND p.effective_from<=statement_timestamp()),0)) INTO rev;
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',q.plan_key,'features',q.features) ORDER BY q.plan_key),'[]') INTO plans FROM(
  SELECT DISTINCT ON(p.plan_key) p.plan_key,coalesce((SELECT jsonb_agg(f.feature_key ORDER BY f.feature_key) FROM ravdic_evoai_entitlement_private.plan_features f WHERE f.policy_id=p.policy_id),'[]') AS features
  FROM ravdic_evoai_entitlement_private.plan_policies p WHERE p.published AND p.effective_from<=statement_timestamp() ORDER BY p.plan_key,p.policy_revision DESC) q;
 IF jsonb_array_length(plans)>15 OR EXISTS(SELECT 1 FROM jsonb_array_elements(plans) j WHERE jsonb_array_length(j->'features')>200) THEN RETURN jsonb_build_object('status',503);END IF;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('features',features,'until',floor(extract(epoch FROM until_at)*1000)::bigint,'revision',rev,'plans',plans));
END $f$;
CREATE FUNCTION ravdic_evoai_entitlement_private.read_subscription(p_access text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE x record;a record;st text;BEGIN
 IF NOT ravdic_evoai_entitlement_private.fixture_enabled() THEN RETURN jsonb_build_object('status',503);END IF;
 SELECT * INTO x FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access);IF NOT FOUND THEN RETURN jsonb_build_object('status',401);END IF;
 SELECT z.*,p.published,p.effective_from,p.plan_key AS catalog_key INTO a FROM ravdic_desktop_grant_private.profile_plan_assignments z LEFT JOIN ravdic_evoai_entitlement_private.plan_policies p ON p.policy_id=z.policy_id WHERE z.subject_id=x.subject_id;
 IF NOT FOUND OR a.catalog_key IS DISTINCT FROM a.plan_key OR a.published IS DISTINCT FROM true OR a.effective_from>statement_timestamp() THEN RETURN jsonb_build_object('status',200,'data',jsonb_build_object('plan','none','status','none','until',NULL));END IF;
 st:=CASE WHEN a.cancelled_at IS NOT NULL THEN 'cancelled' WHEN a.active_until IS NOT NULL AND a.active_until<=statement_timestamp() THEN 'expired' WHEN a.enabled AND a.active_from<=statement_timestamp() THEN 'active' ELSE 'none' END;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('plan',a.plan_key,'status',st,'until',floor(extract(epoch FROM a.active_until)*1000)::bigint));
END $f$;
CREATE FUNCTION ravdic_evoai_entitlement_private.has_feature(p_access text,p_feature text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM ravdic_desktop_grant_private.authenticate_registered_access(p_access) x JOIN LATERAL ravdic_evoai_entitlement_private.effective_grants(x.subject_id) g ON true WHERE g.feature_key=p_feature);
$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_evoai_entitlement_private FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
ROLLBACK;
