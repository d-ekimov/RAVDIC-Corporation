-- Review only. Real emergency disable requires authorized deployment context.
BEGIN;
UPDATE ravdic_desktop_grant_private.control SET mode='disabled' WHERE singleton;
DO $f$ BEGIN
 IF to_regclass('ravdic_evoai_sync_v1.control') IS NOT NULL THEN EXECUTE 'UPDATE ravdic_evoai_sync_v1.control SET mode=''disabled'' WHERE singleton';END IF;
 IF to_regclass('ravdic_evoai_privacy_sync_v1.control') IS NOT NULL THEN EXECUTE 'UPDATE ravdic_evoai_privacy_sync_v1.control SET mode=''disabled'' WHERE singleton';END IF;
 IF to_regclass('ravdic_evoai_wallet_private.control') IS NOT NULL THEN EXECUTE 'UPDATE ravdic_evoai_wallet_private.control SET mode=''disabled'' WHERE singleton';END IF;
END $f$;
-- Generation trigger invalidates all existing pending grants, browser flows and desktop credentials.
-- No common profile, product, role, wallet, sync history or actual user data is deleted.
-- Stop listener and remove proxy route separately. Preserve private tables until retention reviewed.
ROLLBACK;
