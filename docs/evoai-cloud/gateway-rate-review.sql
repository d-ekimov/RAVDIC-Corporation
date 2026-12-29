-- Rollback-only gateway rate bucket, no raw IP or user token retained.
BEGIN;
CREATE TABLE ravdic_desktop_grant_private.rate_buckets(
 bucket_hash bytea PRIMARY KEY CHECK(octet_length(bucket_hash)=32),
 window_start timestamptz NOT NULL,window_seconds integer NOT NULL CHECK(window_seconds BETWEEN 1 AND 3600),
 request_count integer NOT NULL CHECK(request_count BETWEEN 1 AND 1000000)
);
ALTER TABLE ravdic_desktop_grant_private.rate_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ravdic_desktop_grant_private.rate_buckets FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
CREATE FUNCTION ravdic_desktop_grant_private.take_rate(p_authority uuid,p_bucket bytea,p_limit integer,p_window_seconds integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n integer;t timestamptz:=statement_timestamp();BEGIN
 IF octet_length(p_bucket) IS DISTINCT FROM 32 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000
 OR p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 3600 OR NOT ravdic_desktop_grant_private.gateway_health(p_authority) THEN RETURN false;END IF;
 INSERT INTO ravdic_desktop_grant_private.rate_buckets AS b(bucket_hash,window_start,window_seconds,request_count)
 VALUES(p_bucket,t,p_window_seconds,1)
 ON CONFLICT(bucket_hash) DO UPDATE SET window_start=CASE WHEN b.window_start+make_interval(secs=>b.window_seconds)<=t THEN t ELSE b.window_start END,
 window_seconds=CASE WHEN b.window_start+make_interval(secs=>b.window_seconds)<=t THEN p_window_seconds ELSE b.window_seconds END,
 request_count=CASE WHEN b.window_start+make_interval(secs=>b.window_seconds)<=t THEN 1 ELSE least(b.request_count+1,1000000) END
 RETURNING request_count INTO n;
 RETURN n<=p_limit;
END $f$;
CREATE FUNCTION ravdic_desktop_grant_private.prune_rate_buckets(p_limit integer) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE n bigint;BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid limit';END IF;
 DELETE FROM ravdic_desktop_grant_private.rate_buckets r WHERE r.bucket_hash IN(SELECT b.bucket_hash FROM ravdic_desktop_grant_private.rate_buckets b WHERE b.window_start+make_interval(secs=>b.window_seconds)<=statement_timestamp() ORDER BY b.window_start LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $f$;
REVOKE ALL ON FUNCTION ravdic_desktop_grant_private.take_rate(uuid,bytea,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION ravdic_desktop_grant_private.prune_rate_buckets(integer) FROM PUBLIC,anon,authenticated,service_role,ravdic_evoai_gateway;
GRANT EXECUTE ON FUNCTION ravdic_desktop_grant_private.take_rate(uuid,bytea,integer,integer) TO ravdic_evoai_gateway;
ROLLBACK;
