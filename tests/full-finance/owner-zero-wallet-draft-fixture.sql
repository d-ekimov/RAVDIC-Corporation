-- Synthetic disposable fixture only; no real user identity or app data.
DO $g$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'Fixture only';END IF;END $g$;
ALTER TABLE auth.users ADD COLUMN deleted_at timestamptz,ADD COLUMN banned_until timestamptz,ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false,ADD COLUMN email_confirmed_at timestamptz;
INSERT INTO auth.users(id,email_confirmed_at) VALUES('10000000-0000-4000-8000-000000000011',now()),('10000000-0000-4000-8000-000000000012',now());
CREATE TABLE auth.identities(user_id uuid,provider text);
INSERT INTO auth.identities VALUES('10000000-0000-4000-8000-000000000011','google'),('10000000-0000-4000-8000-000000000012','google');
CREATE SCHEMA ravdic_wallet_view_private;CREATE SCHEMA ravdic_media_gallery_private;CREATE SCHEMA ravdic_mobile_session_gate_private;
CREATE TABLE ravdic_wallet_view_private.control(singleton boolean PRIMARY KEY,mode text);CREATE TABLE ravdic_media_gallery_private.control(singleton boolean PRIMARY KEY,mode text);CREATE TABLE ravdic_mobile_session_gate_private.control(singleton boolean PRIMARY KEY,mode text);
CREATE TABLE ravdic_wallet_view_private.pilot_accounts(user_id uuid PRIMARY KEY);CREATE TABLE ravdic_media_gallery_private.pilot_accounts(user_id uuid PRIMARY KEY);CREATE TABLE ravdic_mobile_session_gate_private.pilot_accounts(user_id uuid PRIMARY KEY);
INSERT INTO ravdic_wallet_view_private.control VALUES(true,'pilot');INSERT INTO ravdic_media_gallery_private.control VALUES(true,'pilot');INSERT INTO ravdic_mobile_session_gate_private.control VALUES(true,'disabled');
INSERT INTO ravdic_wallet_view_private.pilot_accounts VALUES('10000000-0000-4000-8000-000000000011');INSERT INTO ravdic_media_gallery_private.pilot_accounts VALUES('10000000-0000-4000-8000-000000000011');
INSERT INTO public.ravdic_currencies(currency_code,name_ru,name_en,symbol,minor_units,is_enabled,deposits_enabled,spending_enabled) VALUES('RUB','Fixture','Fixture','R',2,false,false,false);
INSERT INTO public.ravdic_currency_precision(currency_code,calculation_decimals) VALUES('RUB',6);
INSERT INTO public.ravdic_fund_types(fund_type,name_ru,name_en,bank_refundable,debt_eligible,spending_priority) VALUES('bonus','Bonus','Bonus',false,false,1),('cash','Cash','Cash',true,true,2);
