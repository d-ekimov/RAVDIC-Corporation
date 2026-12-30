-- Review only. No passwords, no LOGIN activation, no live installation.
-- The owner may later authorize a guarded installation of the NOLOGIN identities
-- and a separately reviewed, secret-safe credential bootstrap. Never change this
-- ROLLBACK to COMMIT or enable either identity without exact approval.
BEGIN;
DO $pre$
BEGIN
 IF to_regnamespace('ravdic_evoai_telegram_private') IS NULL OR
    NOT EXISTS (SELECT 1 FROM ravdic_evoai_telegram_private.control WHERE singleton AND mode='disabled') OR
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('ravdic_evoai_telegram_evo_login','ravdic_evoai_telegram_vexa_login')) OR
    (SELECT count(*) FROM pg_roles WHERE rolname IN ('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa') AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)<>2
 THEN RAISE EXCEPTION 'BOT_LOGIN_PRECHECK_STOP'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname IN ('ravdic_evoai_telegram_evo','ravdic_evoai_telegram_vexa')) THEN RAISE EXCEPTION 'BOT_PARENT_MEMBERSHIP_STOP';END IF;
END
$pre$;
CREATE ROLE ravdic_evoai_telegram_evo_login NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
CREATE ROLE ravdic_evoai_telegram_vexa_login NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
GRANT ravdic_evoai_telegram_evo TO ravdic_evoai_telegram_evo_login WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
GRANT ravdic_evoai_telegram_vexa TO ravdic_evoai_telegram_vexa_login WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
DO $post$ DECLARE b text;l text;r text;
BEGIN
 FOREACH b IN ARRAY ARRAY['evo','vexa'] LOOP
  l:='ravdic_evoai_telegram_'||b||'_login';r:='ravdic_evoai_telegram_'||b;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=l AND NOT rolcanlogin AND NOT rolcreateDb AND NOT rolcreaterole AND NOT rolsuper AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit AND rolconnlimit=3)
    OR (SELECT count(*) FROM pg_auth_members m JOIN pg_roles x ON x.oid=m.member WHERE x.rolname=l)<>1
    OR NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid=m.member JOIN pg_roles y ON y.oid=m.roleid WHERE x.rolname=l AND y.rolname=r AND m.set_option AND NOT m.inherit_option AND NOT m.admin_option)
    OR has_schema_privilege(l,'ravdic_evoai_telegram_private','USAGE')
    OR pg_has_role(l,'ravdic_evoai_gateway','SET')
    OR pg_has_role(l,'ravdic_evoai_telegram_'||CASE b WHEN 'evo' THEN 'vexa' ELSE 'evo' END,'SET')
  THEN RAISE EXCEPTION 'BOT_LOGIN_SCOPE_STOP'; END IF;
  -- PG17 may record creator-admin-only membership, but no usable member is permitted.
  IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid=m.roleid JOIN pg_roles y ON y.oid=m.member WHERE x.rolname=l AND (y.rolname<>current_user OR NOT m.admin_option OR m.set_option OR m.inherit_option)) THEN RAISE EXCEPTION 'BOT_LOGIN_CREATOR_MEMBERSHIP_STOP'; END IF;
 END LOOP;
END
$post$;
ROLLBACK;
