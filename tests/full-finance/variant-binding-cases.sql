\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $f$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
SELECT public.ravdic_adjust_wallet('10000000-0000-4000-8000-000000000002','RUB',15000,'fixture-variant-bonus','Synthetic isolated variant tests');
DO $f$ DECLARE s uuid; p uuid; BEGIN
 s:=public.ravdic_create_billing_service('ai_studio','fixture.variant.flash','synthetic','fixture-shared-image','Fixture Flash','Fixture Flash');
 p:=public.ravdic_publish_service_price(s,'RUB','image',1,1750000,87500,transaction_timestamp());
 PERFORM public.ravdic_set_billing_service_enabled(s,true);
 INSERT INTO ravdic_ai_receipt_private.variant_routes VALUES('fixture-shared.flash','fixture-shared-image','flash',s,'image',true);
 INSERT INTO ravdic_ai_receipt_private.variant_versions VALUES('fixture-shared.flash',p,'synthetic_fixture',true);
 s:=public.ravdic_create_billing_service('ai_studio','fixture.variant.pro','synthetic','fixture-shared-image','Fixture Pro','Fixture Pro');
 p:=public.ravdic_publish_service_price(s,'RUB','image',1,52500000,2625000,transaction_timestamp());
 PERFORM public.ravdic_set_billing_service_enabled(s,true);
 INSERT INTO ravdic_ai_receipt_private.variant_routes VALUES('fixture-shared.pro','fixture-shared-image','pro',s,'image',true);
 INSERT INTO ravdic_ai_receipt_private.variant_versions VALUES('fixture-shared.pro',p,'synthetic_fixture',true);
 s:=public.ravdic_create_billing_service('ai_studio','fixture.variant.disabled','synthetic','fixture-shared-image','Fixture Disabled','Fixture Disabled');
 p:=public.ravdic_publish_service_price(s,'RUB','image',1,1000000,50000,transaction_timestamp());
 PERFORM public.ravdic_set_billing_service_enabled(s,true);
 INSERT INTO ravdic_ai_receipt_private.variant_routes VALUES('fixture-shared.disabled','fixture-shared-image','disabled',s,'image',false);
 INSERT INTO ravdic_ai_receipt_private.variant_versions VALUES('fixture-shared.disabled',p,'synthetic_fixture',false);
END $f$;
CREATE FUNCTION pg_temp.price(k text) RETURNS uuid LANGUAGE sql AS $f$ SELECT price_id FROM ravdic_ai_receipt_private.variant_versions WHERE route_key=k $f$;
CREATE FUNCTION pg_temp.req(k text) RETURNS uuid LANGUAGE sql AS $f$ SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key=k $f$;
CREATE FUNCTION pg_temp.prepare(k text,route text,variant text,price uuid,digest text,expiry timestamptz) RETURNS jsonb LANGUAGE sql AS $f$
SELECT ravdic_ai_receipt_private.prepare_variant('10000000-0000-4000-8000-000000000002',k,route,'fixture-shared-image',variant,price,digest,1,expiry) $f$;
DO $f$ DECLARE expiry timestamptz:=clock_timestamp()+interval '1 hour'; a jsonb; b jsonb; bad boolean; before_count bigint; BEGIN
 a:=pg_temp.prepare('fixture-media-variant-flash','fixture-shared.flash','flash',pg_temp.price('fixture-shared.flash'),repeat('a',64),expiry);
 b:=pg_temp.prepare('fixture-media-variant-pro','fixture-shared.pro','pro',pg_temp.price('fixture-shared.pro'),repeat('b',64),expiry);
 PERFORM pg_temp.check_true(a->>'holdMinor'='184' AND b->>'holdMinor'='5513','same provider slug Flash vs Pro use exact different service and price');
 PERFORM pg_temp.check_true((pg_temp.prepare('fixture-media-variant-flash','fixture-shared.flash','flash',pg_temp.price('fixture-shared.flash'),repeat('a',64),expiry)->>'dispatch')='false','exact variant retry cannot dispatch twice');
 SELECT count(*) INTO before_count FROM public.ravdic_usage_requests;
 bad:=false; BEGIN PERFORM pg_temp.prepare('fixture-media-variant-badmode','fixture-shared.flash','pro',pg_temp.price('fixture-shared.flash'),repeat('c',64),expiry); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad,'wrong mode on same slug rejected');
 bad:=false; BEGIN PERFORM pg_temp.prepare('fixture-media-variant-badprice','fixture-shared.flash','flash',pg_temp.price('fixture-shared.pro'),repeat('c',64),expiry); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad,'Pro price cannot bind Flash');
 bad:=false; BEGIN PERFORM pg_temp.prepare('fixture-media-variant-flash','fixture-shared.pro','pro',pg_temp.price('fixture-shared.pro'),repeat('a',64),expiry); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad,'same idempotency key cannot change variant');
 bad:=false; BEGIN PERFORM pg_temp.prepare('fixture-media-variant-flash','fixture-shared.flash','flash',pg_temp.price('fixture-shared.flash'),repeat('d',64),expiry); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad,'same idempotency key cannot mutate canonical parameter digest');
 bad:=false; BEGIN PERFORM pg_temp.prepare('fixture-media-variant-disabled','fixture-shared.disabled','disabled',pg_temp.price('fixture-shared.disabled'),repeat('e',64),expiry); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad,'disabled/unreviewed variant cannot dispatch');
 PERFORM pg_temp.check_true((SELECT count(*)=before_count FROM public.ravdic_usage_requests),'invalid requests created no native rows');
END $f$;
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.req('fixture-media-variant-flash'),'fixture-flash-task');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.req('fixture-media-variant-pro'),'fixture-pro-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_variant(pg_temp.req('fixture-media-variant-pro'),'fixture-pro-task','succeeded','fixture-variant-pro-receipt','fixture-shared.pro','fixture-shared-image','flash',pg_temp.price('fixture-shared.pro'),repeat('b',64),'image','1','52500000000000000')->>'status'='review_required','same slug returned wrong variant quarantined before settlement');
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM public.ravdic_usage_settlements WHERE request_id=pg_temp.req('fixture-media-variant-pro')),'wrong variant produced no settlement');
-- Native price publication creates a new immutable version, leaving existing reservation on old version.
SELECT public.ravdic_publish_service_price((SELECT service_id FROM ravdic_ai_receipt_private.variant_routes WHERE route_key='fixture-shared.flash'),'RUB','image',1,2000000,100000,transaction_timestamp());
DO $f$ DECLARE bad boolean:=false; n bigint; BEGIN
 SELECT count(*) INTO n FROM public.ravdic_usage_requests;
 BEGIN PERFORM pg_temp.prepare('fixture-media-variant-stale','fixture-shared.flash','flash',pg_temp.price('fixture-shared.flash'),repeat('f',64),clock_timestamp()+interval '1 hour'); EXCEPTION WHEN SQLSTATE '22023' THEN bad:=true; END;
 PERFORM pg_temp.check_true(bad AND (SELECT count(*)=n FROM public.ravdic_usage_requests),'stale reviewed price cannot dispatch and native claim rolls back');
END $f$;
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_variant(pg_temp.req('fixture-media-variant-flash'),'fixture-flash-task','succeeded','fixture-variant-flash-receipt','fixture-shared.flash','fixture-shared-image','flash',pg_temp.price('fixture-shared.flash'),repeat('a',64),'image','1','1750000000000000')->>'status'='settled','in-flight Flash settles on immutable old price even after new version publication');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_variant(pg_temp.req('fixture-media-variant-flash'),'fixture-flash-task','succeeded','fixture-variant-flash-receipt','fixture-shared.flash','fixture-shared-image','flash',pg_temp.price('fixture-shared.flash'),repeat('a',64),'image','1','1750000000000000')->>'status'='identical_settlement','identical variant receipt cannot settle twice');
SELECT pg_temp.check_true(NOT has_table_privilege('authenticated','ravdic_ai_receipt_private.variant_requests','SELECT') AND NOT has_table_privilege('service_role','ravdic_ai_receipt_private.variant_versions','UPDATE') AND NOT has_function_privilege('anon','ravdic_ai_receipt_private.prepare_variant(uuid,text,text,text,text,uuid,text,bigint,timestamptz)','EXECUTE'),'client and generic service roles cannot mutate private binding');
