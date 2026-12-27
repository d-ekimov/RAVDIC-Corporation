-- DRAFT ONLY. Main RAVDIC Cloud admin overview, no automatic deployment.
-- No Production or Staging writes, no financial operations and no real user data.
-- Separate permission-scoped aggregate endpoints. Do not query these on a live project
-- until the isolated verification, backup/restore and authorized deployment are complete.

BEGIN;

DO $overview_preflight$
BEGIN
    IF to_regprocedure('public.ravdic_has_permission(text)') IS NULL
       OR (SELECT count(*) FROM public.ravdic_permissions
          WHERE permission_key IN ('users.read','products.access_manage','products.use')) <> 3 THEN
        RAISE EXCEPTION 'Existing overview permissions or helper unavailable';
    END IF;
END;
$overview_preflight$;

-- Current Auth account rows, and registrations in a bounded rolling period.
-- Not unique humans, not verified or active users, no individual rows.
CREATE FUNCTION public.ravdic_admin_user_overview(p_days integer DEFAULT 30)
RETURNS TABLE(total_accounts bigint,new_registrations bigint,window_start timestamptz,window_end timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $user_overview$
DECLARE
    t_end timestamptz := statement_timestamp();
    t_start timestamptz;
BEGIN
    IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
       OR public.ravdic_has_permission('users.read') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN
        RAISE EXCEPTION 'Invalid registration window' USING ERRCODE='22023';
    END IF;
    -- Exactly 24 hours per day; no browser timezone or DST boundary effects.
    t_start := t_end - p_days * interval '24 hours';
    RETURN QUERY SELECT count(*),
        count(*) FILTER (WHERE u.created_at>=t_start AND u.created_at<=t_end),
        t_start,t_end
        FROM auth.users u;
END;
$user_overview$;

-- Effective explicitly assigned product access as of transaction time.
-- Same predicate as existing ravdic_has_product_access: active/early_access,
-- not expired, product not archived, and user has the products.use permission.
-- This is authorization assignment state, not actual product usage or subscription count.
CREATE FUNCTION public.ravdic_admin_product_access_overview(p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS TABLE(product_key text,product_name text,product_status text,eligible_assigned_accounts bigint,as_of timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $product_overview$
DECLARE
    t_as_of timestamptz := now();
BEGIN
    IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
       OR public.ravdic_has_permission('products.access_manage') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF p_limit IS NULL OR p_offset IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
        RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023';
    END IF;
    RETURN QUERY
        WITH page AS (
            SELECT p.product_key,p.name,p.status
            FROM public.ravdic_products p
            ORDER BY p.product_key LIMIT p_limit OFFSET p_offset
        ),
        counts AS (
            SELECT up.product_key,count(*) AS n
            FROM public.ravdic_user_products up
            JOIN page pp ON pp.product_key=up.product_key
            WHERE pp.status<>'archived'
              AND up.access_status IN ('active','early_access')
              AND (up.expires_at IS NULL OR up.expires_at>t_as_of)
              AND EXISTS (
                SELECT 1 FROM public.ravdic_user_roles ur
                JOIN public.ravdic_role_permissions rp ON rp.role_key=ur.role_key
                WHERE ur.user_id=up.user_id AND rp.permission_key='products.use'
              )
            GROUP BY up.product_key
        )
        SELECT pp.product_key,pp.name,pp.status,coalesce(c.n,0::bigint),t_as_of
        FROM page pp LEFT JOIN counts c ON c.product_key=pp.product_key
        ORDER BY pp.product_key;
END;
$product_overview$;

-- Grant only execution of these narrowly scoped read functions; no direct data grants.
REVOKE ALL ON FUNCTION public.ravdic_admin_user_overview(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ravdic_admin_product_access_overview(integer,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_admin_user_overview(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_admin_product_access_overview(integer,integer) TO authenticated;

COMMIT;
