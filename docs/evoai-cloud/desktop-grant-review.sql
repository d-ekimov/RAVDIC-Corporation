-- Isolated review of the desktop proof-bound authorization code exchange.
-- Not a production migration. Does NOT mint credentials or give clients RPC access.
BEGIN;
CREATE SCHEMA ravdic_desktop_grant_private;
REVOKE ALL ON SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE ravdic_desktop_grant_private.grants (
  code_hash bytea PRIMARY KEY CHECK(octet_length(code_hash)=32),
  subject_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  upstream_session_id uuid NOT NULL REFERENCES auth.sessions(id) ON DELETE CASCADE,
  upstream_client_id uuid NOT NULL,
  issued_aal text NOT NULL CHECK(issued_aal IN ('aal1','aal2')),
  redirect_uri text NOT NULL CHECK(redirect_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'),
  challenge text NOT NULL CHECK(challenge ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK(expires_at > created_at AND expires_at <= created_at+interval '2 minutes')
);
ALTER TABLE ravdic_desktop_grant_private.grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION ravdic_desktop_grant_private.valid_redirect(p_uri text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN p_uri ~ '^http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/callback$'
 THEN split_part(split_part(p_uri,':',3),'/',1)::int BETWEEN 1024 AND 65535 ELSE false END
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.authoritative_session(p_subject uuid,p_session uuid,p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(
  SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id
   WHERE u.id=p_subject AND s.id=p_session AND s.oauth_client_id=p_client
   AND (s.not_after IS NULL OR s.not_after>statement_timestamp())
   AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE
   AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
   AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)
   AND(NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified') OR s.aal::text='aal2')
 );
$f$;
CREATE FUNCTION ravdic_desktop_grant_private.issue_grant(
 p_hash bytea,p_subject uuid,p_session uuid,p_client uuid,p_redirect text,p_challenge text,p_expires timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF octet_length(p_hash) IS DISTINCT FROM 32 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false)
  OR coalesce(p_challenge,'') !~ '^[A-Za-z0-9_-]{43}$'
  OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '2 minutes'
  OR NOT ravdic_desktop_grant_private.authoritative_session(p_subject,p_session,p_client)
 THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.grants(code_hash,subject_id,upstream_session_id,upstream_client_id,issued_aal,redirect_uri,challenge,expires_at)
 SELECT p_hash,p_subject,p_session,p_client,s.aal::text,p_redirect,p_challenge,p_expires FROM auth.sessions s WHERE s.id=p_session AND s.user_id=p_subject AND s.oauth_client_id=p_client AND s.aal::text IN('aal1','aal2') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.consume_grant(p_code text,p_verifier text,p_redirect text,p_client uuid)
 RETURNS TABLE(subject_id uuid,upstream_session_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF coalesce(p_code,'') !~ '^[A-Za-z0-9_-]{43}$' OR coalesce(p_verifier,'') !~ '^[A-Za-z0-9_-]{43}$'
 OR NOT coalesce(ravdic_desktop_grant_private.valid_redirect(p_redirect),false) OR p_client IS NULL THEN RETURN;END IF;
 -- Atomic one-winner consumption. No bearer access token/refresh token stored or returned.
 RETURN QUERY DELETE FROM ravdic_desktop_grant_private.grants g
  WHERE g.code_hash=sha256(convert_to(p_code,'UTF8'))
    AND g.challenge=translate(rtrim(encode(sha256(convert_to(p_verifier,'UTF8')),'base64'),'='),'+/','-_')
    AND g.redirect_uri=p_redirect AND g.upstream_client_id=p_client
    AND g.expires_at>statement_timestamp()
    AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=g.upstream_session_id AND s.aal::text=g.issued_aal)
    AND ravdic_desktop_grant_private.authoritative_session(g.subject_id,g.upstream_session_id,g.upstream_client_id)
  RETURNING g.subject_id,g.upstream_session_id;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ravdic_desktop_grant_private FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK;
