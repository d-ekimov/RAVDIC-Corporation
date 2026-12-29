CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,is_anonymous boolean DEFAULT false,banned_until timestamptz,email_confirmed_at timestamptz,phone_confirmed_at timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users,oauth_client_id uuid,not_after timestamptz,aal text NOT NULL DEFAULT 'aal1');
CREATE TABLE auth.mfa_factors(user_id uuid REFERENCES auth.users,status text NOT NULL);
INSERT INTO auth.users(id,email_confirmed_at) VALUES('11111111-1111-4111-8111-111111111111',now()),('22222222-2222-4222-8222-222222222222',now());
INSERT INTO auth.sessions(id,user_id,oauth_client_id) VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),('cccccccc-cccc-4ccc-8ccc-cccccccccccc','22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
