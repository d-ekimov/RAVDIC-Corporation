\set ON_ERROR_STOP on
DO $guard$ BEGIN IF current_database()<>'ravdic_full_finance_fixture' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'fixture-only database required'; END IF; END $guard$;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $f$;
CREATE FUNCTION pg_temp.media_request(k text) RETURNS uuid LANGUAGE sql AS $f$ SELECT request_id FROM public.ravdic_usage_requests WHERE idempotency_key=k $f$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
-- Scratch bonus only; no real deposit, no provider request.
SELECT public.ravdic_adjust_wallet('10000000-0000-4000-8000-000000000002','RUB',10000,'fixture-media-bonus','Synthetic media test credits');
INSERT INTO public.ravdic_billing_units(unit_key,name_ru,name_en) VALUES('image','Image','Image'),('video_second','Second','Second'),('character','Character','Character');
DO $f$ DECLARE s uuid; BEGIN
 s:=public.ravdic_create_billing_service('ai_studio','fixture.image','synthetic','fixture-image','Fixture image','Fixture image');
 PERFORM public.ravdic_publish_service_price(s,'RUB','image',1,1750000,87500,transaction_timestamp());PERFORM public.ravdic_set_billing_service_enabled(s,true);
 s:=public.ravdic_create_billing_service('ai_studio','fixture.video','synthetic','fixture-video','Fixture video','Fixture video');
 PERFORM public.ravdic_publish_service_price(s,'RUB','video_second',1,7000000,350000,transaction_timestamp());PERFORM public.ravdic_set_billing_service_enabled(s,true);
 s:=public.ravdic_create_billing_service('ai_studio','fixture.tts','synthetic','fixture-tts','Fixture TTS','Fixture TTS');
 PERFORM public.ravdic_publish_service_price(s,'RUB','character',1000,900000,45000,transaction_timestamp());PERFORM public.ravdic_set_billing_service_enabled(s,true);
 s:=public.ravdic_create_billing_service('ai_studio','fixture.badmedia','synthetic','fixture-badmedia','Fixture wrong markup','Fixture wrong markup');
 PERFORM public.ravdic_publish_service_price(s,'RUB','image',1,1750000,1,transaction_timestamp());PERFORM public.ravdic_set_billing_service_enabled(s,true);
END $f$;
DO $f$ DECLARE s uuid; expires timestamptz:=clock_timestamp()+interval '1 hour'; first jsonb; dup jsonb; BEGIN
 SELECT service_id INTO s FROM public.ravdic_billing_services WHERE service_key='fixture.image';
 first:=ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',s,'fixture-media-image',repeat('1',64),'fixture-image','image',1,expires);
 PERFORM pg_temp.check_true(first->>'dispatch'='true' AND first->>'holdMinor'='184','image exact 5 percent upper hold ceil and one claim');
 dup:=ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',s,'fixture-media-image',repeat('1',64),'fixture-image','image',1,expires);
 PERFORM pg_temp.check_true(dup->>'dispatch'='false' AND dup->>'requestId'=first->>'requestId','image retry cannot dispatch twice');
END $f$;
SELECT pg_temp.check_true(ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-image'),'synthetic-image-task')='bound','async task ID bound once');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-image'),'synthetic-image-task')='identical_task','task ID replay is idempotent');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-image'),'synthetic-image-task','running',NULL,'fixture-image','image',NULL,NULL)->>'status'='pending','running status does not settle');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.ravdic_usage_settlements WHERE request_id=pg_temp.media_request('fixture-media-image')),'no settlement while media pending');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-image'),'synthetic-image-task','succeeded','fixture-image-receipt','fixture-image','image','1','1750000000000000')=jsonb_build_object('status','settled','chargedMinor','183'),'image exact source cost and 5 percent settled with sub-minor carry');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-image'),'synthetic-image-task','succeeded','fixture-image-receipt','fixture-image','image','1','1750000000000000')->>'status'='identical_settlement','identical asynchronous result cannot charge twice');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-image'),'synthetic-image-task','pending',NULL,'fixture-image','image',NULL,NULL)->>'status'='identical_settlement','late pending status does not erase settled result');
SELECT pg_temp.check_true((SELECT remainder_atoms=7605000000000 FROM public.ravdic_billing_accumulators WHERE user_id='10000000-0000-4000-8000-000000000002'),'image fractional cost carried exactly');
SELECT pg_temp.check_true((ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.video'),'fixture-media-video',repeat('2',64),'fixture-video','video_second',3,clock_timestamp()+interval '1 hour')->>'holdMinor')='2205','three synthetic video seconds exact upper hold');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-video'),'synthetic-video-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-video'),'synthetic-video-task','succeeded','fixture-video-receipt','fixture-video','video_second','3','21000000000000000')=jsonb_build_object('status','settled','chargedMinor','2205'),'video actual 21 RUB plus 5 percent exact in isolated kernel');
SELECT pg_temp.check_true((ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.tts'),'fixture-media-tts',repeat('3',64),'fixture-tts','character',22,clock_timestamp()+interval '1 hour')->>'holdMinor')='3','TTS 22 synthetic characters conservative minor reserve');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-tts'),'synthetic-tts-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-tts'),'synthetic-tts-task','succeeded','fixture-tts-receipt','fixture-tts','character','22','19800000000000')=jsonb_build_object('status','settled','chargedMinor','2'),'TTS character amount exact cost/source and carry');
SELECT pg_temp.check_true((SELECT remainder_atoms=8395000000000 FROM public.ravdic_billing_accumulators WHERE user_id='10000000-0000-4000-8000-000000000002'),'mixed text, image, video and TTS exact shared remainder');
DO $f$ DECLARE k text; BEGIN
 FOREACH k IN ARRAY ARRAY['fixture-media-fail','fixture-media-mismatch','fixture-media-task-a','fixture-media-task-b','fixture-media-unit','fixture-media-overrun'] LOOP
  PERFORM ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.image'),k,repeat('4',64),'fixture-image','image',1,clock_timestamp()+interval '1 hour');
 END LOOP;
END $f$;
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-fail'),'synthetic-fail-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-fail'),'synthetic-fail-task','failed',NULL,'fixture-image','image',NULL,NULL)->>'status'='review_required','failure with unknown charge cannot mark usage free or cancel consumed hold');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-mismatch'),'synthetic-mismatch-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-mismatch'),'synthetic-mismatch-task','succeeded','fixture-bad-media-cost','fixture-image','image','1','1')->>'status'='review_required','unreconciled media cost rejected');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-unit'),'synthetic-unit-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-unit'),'synthetic-unit-task','succeeded','fixture-bad-media-unit','fixture-image','character','1','1')->>'status'='review_required','wrong non-token unit rejected');
SELECT ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-overrun'),'synthetic-overrun-task');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.finish_media(pg_temp.media_request('fixture-media-overrun'),'synthetic-overrun-task','succeeded','fixture-media-overrun-receipt','fixture-image','image','2','3500000000000000')->>'status'='review_required','quantity overrun rejected');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-task-a'),'synthetic-shared-task')='bound','first task claim assigned');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.bind_media_task(pg_temp.media_request('fixture-media-task-b'),'synthetic-shared-task')='review_required','same provider task ID on different request blocked');
SELECT pg_temp.check_true(ravdic_ai_receipt_private.status(pg_temp.media_request('fixture-media-task-a'))='review_required' AND ravdic_ai_receipt_private.status(pg_temp.media_request('fixture-media-task-b'))='review_required','task collision quarantines both');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.ravdic_usage_items i JOIN public.ravdic_usage_requests r USING(request_id) WHERE r.idempotency_key IN('fixture-media-fail','fixture-media-mismatch','fixture-media-task-a','fixture-media-task-b','fixture-media-unit','fixture-media-overrun')),'unverified media paths write no usage item');
SELECT pg_temp.check_true((SELECT count(*)=6 FROM public.ravdic_wallet_holds h JOIN public.ravdic_usage_reservations res USING(hold_id) JOIN public.ravdic_usage_requests r USING(request_id) WHERE r.idempotency_key IN('fixture-media-fail','fixture-media-mismatch','fixture-media-task-a','fixture-media-task-b','fixture-media-unit','fixture-media-overrun') AND h.status='active'),'review paths retain active consumed reservations');
DO $f$ BEGIN BEGIN PERFORM ravdic_ai_receipt_private.prepare_media('10000000-0000-4000-8000-000000000002',(SELECT service_id FROM public.ravdic_billing_services WHERE service_key='fixture.badmedia'),'fixture-media-wrong-markup',repeat('5',64),'fixture-badmedia','image',1,clock_timestamp()+interval '1 hour');RAISE EXCEPTION 'wrong markup accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'Fixture media snapshot not exact' THEN RAISE;END IF;END;RAISE NOTICE 'PASS: wrong non-token markup fails before reservation';END $f$;
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.ravdic_usage_requests WHERE idempotency_key='fixture-media-wrong-markup'),'failed prepare rolls back request and reservation');
SELECT pg_temp.check_true(NOT has_function_privilege('authenticated','ravdic_ai_receipt_private.finish_media(uuid,text,text,text,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('service_role','ravdic_ai_receipt_private.finish_media(uuid,text,text,text,text,text,text,text)','EXECUTE'),'no client/service_role execute grant for media candidate');
SELECT pg_temp.check_true((SELECT bool_and(balance_correct AND reserve_correct) FROM public.ravdic_reconcile_wallets()),'actual wallet balances and reserved funds reconcile after media');
SELECT pg_temp.check_true((SELECT bool_and(balance_correct AND reserve_correct) FROM public.ravdic_reconcile_wallet_funds()),'actual per-fund balance/reserve reconcile');
SELECT pg_temp.check_true((SELECT bool_and(remainder_correct) FROM public.ravdic_reconcile_billing_accumulators()),'shared exact remainder reconciliation after mixed operations');
