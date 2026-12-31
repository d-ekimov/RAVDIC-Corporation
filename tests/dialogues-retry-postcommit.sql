\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'dialogue_review_fixture' OR current_user<>'fixture_root' THEN RAISE EXCEPTION 'fixture-only'; END IF; END $$;
-- First transaction commits without returning a receipt to the simulated client.
BEGIN;
SELECT set_config('fixture.uid','10000000-0000-4000-8000-000000000001',true),set_config('fixture.aal','aal2',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN r:=public.ravdic_dialogue_send('admin',NULL,'10000000-0000-4000-8000-000000000003','synthetic apology','20000000-0000-4000-8000-000000000001');IF r->>'already_sent'<>'false' THEN RAISE EXCEPTION 'first send did not commit';END IF;END $$;
COMMIT;
CREATE TEMP TABLE fixture_original AS SELECT thread_id,message_id FROM ravdic_dialogues_private.messages;
BEGIN;
SELECT set_config('fixture.uid','10000000-0000-4000-8000-000000000001',true),set_config('fixture.aal','aal2',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb;h jsonb; BEGIN
r:=public.ravdic_dialogue_send('admin',NULL,'10000000-0000-4000-8000-000000000003','synthetic apology','20000000-0000-4000-8000-000000000001');
IF r->>'already_sent'<>'true' THEN RAISE EXCEPTION 'not replay';END IF;
h:=public.ravdic_dialogue_history('admin',(r->>'thread_id')::uuid,NULL,50);
IF jsonb_array_length(h)<>1 OR h->0->>'message_id'<>r->>'message_id' THEN RAISE EXCEPTION 'receipt or history mismatch';END IF;
PERFORM set_config('fixture.thread',r->>'thread_id',false),set_config('fixture.message',r->>'message_id',false);
BEGIN PERFORM public.ravdic_dialogue_send('admin',NULL,'10000000-0000-4000-8000-000000000003','changed body','20000000-0000-4000-8000-000000000001');RAISE EXCEPTION 'changed body accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
END $$;
COMMIT;
DO $$ BEGIN IF (SELECT count(*) FROM ravdic_dialogues_private.messages)<>1 OR (SELECT count(*) FROM ravdic_notifications_private.notices)<>1 OR (SELECT count(*) FROM public.fixture_audit)<>1 OR NOT EXISTS(SELECT FROM fixture_original WHERE thread_id=current_setting('fixture.thread')::uuid AND message_id=current_setting('fixture.message')::uuid) OR NOT EXISTS(SELECT FROM ravdic_notifications_private.notices WHERE recipient_id='10000000-0000-4000-8000-000000000003' AND kind='admin_message' AND source_key='dialogue:'||current_setting('fixture.message')) THEN RAISE EXCEPTION 'duplicate write/notice/audit or receipt mismatch';END IF; END $$;
-- Role and recipient isolation against exact migration RPC.
SELECT set_config('fixture.uid','10000000-0000-4000-8000-000000000003',false),set_config('fixture.aal','aal1',false);
SET ROLE authenticated;
DO $$ DECLARE h jsonb;BEGIN
h:=public.ravdic_dialogue_history('user',current_setting('fixture.thread')::uuid,NULL,50);
IF jsonb_array_length(h)<>1 OR h->0->>'body'<>'synthetic apology' OR h->0->>'author_id' IS NOT NULL THEN RAISE EXCEPTION 'recipient isolation failed';END IF;
BEGIN PERFORM public.ravdic_dialogue_history('admin',current_setting('fixture.thread')::uuid,NULL,50);RAISE EXCEPTION 'recipient admin access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SELECT set_config('fixture.uid','10000000-0000-4000-8000-000000000004',false);
SET ROLE authenticated;
DO $$ BEGIN
IF jsonb_array_length(public.ravdic_dialogue_list('user',50,0))<>0 THEN RAISE EXCEPTION 'foreign list';END IF;
BEGIN PERFORM public.ravdic_dialogue_history('user',current_setting('fixture.thread')::uuid,NULL,50);RAISE EXCEPTION 'foreign read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
BEGIN PERFORM public.ravdic_dialogue_send('user',current_setting('fixture.thread')::uuid,NULL,'foreign','20000000-0000-4000-8000-000000000002');RAISE EXCEPTION 'foreign send';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SELECT set_config('fixture.uid','10000000-0000-4000-8000-000000000002',false),set_config('fixture.aal','aal2',false);
SET ROLE authenticated;
DO $$ BEGIN
IF jsonb_array_length(public.ravdic_dialogue_list('admin',50,0))<>0 THEN RAISE EXCEPTION 'foreign admin list';END IF;
BEGIN PERFORM public.ravdic_dialogue_history('admin',current_setting('fixture.thread')::uuid,NULL,50);RAISE EXCEPTION 'foreign admin read';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
SELECT 'DIALOGUE_ACTUAL_RPC_LOST_RECEIPT_ONE_MESSAGE_NOTICE_AUDIT_OWNER_RECIPIENT_ISOLATION_PASS';
