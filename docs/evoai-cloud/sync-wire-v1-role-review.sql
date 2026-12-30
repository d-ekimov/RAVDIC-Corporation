BEGIN;
GRANT USAGE ON SCHEMA ravdic_evoai_sync_v1 TO ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_evoai_sync_v1.identity(text),ravdic_evoai_sync_v1.get_consent(text),ravdic_evoai_sync_v1.set_consent(text,uuid,text[],text[],text),ravdic_evoai_sync_v1.push(text,jsonb,text),ravdic_evoai_sync_v1.pull(text,text[],text,bigint,integer) TO ravdic_evoai_gateway;
DO $f$ BEGIN
 IF has_function_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.subject_enabled(uuid)','EXECUTE') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.pilot_subjects','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.pilot_subjects','UPDATE') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','SELECT') OR has_table_privilege('ravdic_evoai_gateway','ravdic_evoai_sync_v1.records','UPDATE') OR has_function_privilege('authenticated','ravdic_evoai_sync_v1.push(text,jsonb,text)','EXECUTE') OR has_function_privilege('anon','ravdic_evoai_sync_v1.pull(text,text[],text,bigint,integer)','EXECUTE') THEN RAISE EXCEPTION 'sync privilege drift';END IF;
END $f$;
ROLLBACK;
