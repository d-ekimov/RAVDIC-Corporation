-- DRAFT ONLY: proposed support extension for main RAVDIC Cloud.
-- Not in automatic migrations; test and review in isolated environment before any hosted use.
-- No deployment approval is implied. Staging remains unused. No external messages or payments.

BEGIN;

DO $support_preflight$
BEGIN
    IF to_regprocedure('public.ravdic_has_permission(text)') IS NULL
       OR to_regprocedure('public.ravdic_write_audit_event(uuid,text,text,text,text,jsonb)') IS NULL
       OR (SELECT count(*) FROM public.ravdic_permissions
           WHERE permission_key IN ('support.create','support.manage')) <> 2 THEN
        RAISE EXCEPTION 'Existing support permissions or required helpers not available';
    END IF;
END;
$support_preflight$;

CREATE TABLE public.ravdic_support_tickets (
    ticket_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 160),
    body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
    staff_reply text CHECK (staff_reply IS NULL OR char_length(btrim(staff_reply)) BETWEEN 1 AND 4000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    UNIQUE (user_id, request_id),
    CHECK ((status = 'resolved') = (resolved_at IS NOT NULL)),
    CHECK (status <> 'resolved' OR staff_reply IS NOT NULL)
);
CREATE INDEX ravdic_support_owner_created_idx ON public.ravdic_support_tickets
    (user_id, created_at DESC, ticket_id DESC);
CREATE INDEX ravdic_support_status_created_idx ON public.ravdic_support_tickets
    (status, created_at DESC, ticket_id DESC);
ALTER TABLE public.ravdic_support_tickets ENABLE ROW LEVEL SECURITY;
-- No direct browser mutation. Direct reads are scoped to one owner and support.create.
REVOKE ALL ON TABLE public.ravdic_support_tickets FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ravdic_support_tickets TO authenticated;
CREATE POLICY "Users read own support only" ON public.ravdic_support_tickets
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id
       AND (SELECT public.ravdic_has_permission('support.create')));

-- A user may create a private ticket at AAL1. Identity comes from trusted session only.
-- Suggested abuse limits (review before release): 5 active tickets, 10 new tickets per rolling day.
-- Idempotent retries use client-generated request UUID, not user-provided account ID.
CREATE FUNCTION public.ravdic_create_support_ticket(
    p_request_id uuid, p_subject text, p_body text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $support_create$
DECLARE
    a uuid := auth.uid();
    prior public.ravdic_support_tickets%ROWTYPE;
    new_id uuid;
BEGIN
    IF a IS NULL OR public.ravdic_has_permission('support.create') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF p_request_id IS NULL OR p_subject IS NULL OR p_body IS NULL
       OR char_length(p_subject) > 160 OR char_length(p_body) > 4000
       OR char_length(btrim(p_subject)) < 1 OR char_length(btrim(p_body)) < 1 THEN
        RAISE EXCEPTION 'Invalid support text or request' USING ERRCODE='22023';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ravdic_support:' || a::text,0));
    SELECT * INTO prior FROM public.ravdic_support_tickets WHERE user_id=a AND request_id=p_request_id;
    IF FOUND THEN
        IF prior.subject IS DISTINCT FROM btrim(p_subject) OR prior.body IS DISTINCT FROM btrim(p_body) THEN
            RAISE EXCEPTION 'Request identifier already used' USING ERRCODE='22023';
        END IF;
        RETURN prior.ticket_id;
    END IF;
    IF (SELECT count(*) FROM public.ravdic_support_tickets WHERE user_id=a AND status IN ('open','in_progress')) >= 5
       OR (SELECT count(*) FROM public.ravdic_support_tickets WHERE user_id=a AND created_at>=now()-interval '1 day') >= 10 THEN
        RAISE EXCEPTION 'Support request limit reached' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.ravdic_support_tickets (user_id,request_id,subject,body)
    VALUES (a,p_request_id,btrim(p_subject),btrim(p_body)) RETURNING ticket_id INTO new_id;
    RETURN new_id;
END;
$support_create$;

CREATE FUNCTION public.ravdic_get_my_support_tickets(p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS TABLE(ticket_id uuid,subject text,body text,status text,staff_reply text,created_at timestamptz,updated_at timestamptz,resolved_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO ''
AS $support_my$
BEGIN
    IF auth.uid() IS NULL OR public.ravdic_has_permission('support.create') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF p_limit IS NULL OR p_offset IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
        RAISE EXCEPTION 'Invalid pagination' USING ERRCODE='22023';
    END IF;
    RETURN QUERY SELECT t.ticket_id,t.subject,t.body,t.status,t.staff_reply,t.created_at,t.updated_at,t.resolved_at
      FROM public.ravdic_support_tickets t WHERE t.user_id=auth.uid()
      ORDER BY t.created_at DESC,t.ticket_id DESC LIMIT p_limit OFFSET p_offset;
END;
$support_my$;

-- Staff can read private tickets only with both AAL2 and support.manage.
CREATE FUNCTION public.ravdic_get_support_tickets(p_status text DEFAULT NULL,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS TABLE(ticket_id uuid,user_id uuid,subject text,body text,status text,staff_reply text,created_at timestamptz,updated_at timestamptz,resolved_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $support_staff$
BEGIN
    IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
       OR public.ravdic_has_permission('support.manage') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF (p_status IS NOT NULL AND p_status NOT IN ('open','in_progress','resolved'))
       OR p_limit IS NULL OR p_offset IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
        RAISE EXCEPTION 'Invalid support filter or pagination' USING ERRCODE='22023';
    END IF;
    RETURN QUERY SELECT t.ticket_id,t.user_id,t.subject,t.body,t.status,t.staff_reply,t.created_at,t.updated_at,t.resolved_at
      FROM public.ravdic_support_tickets t WHERE p_status IS NULL OR t.status=p_status
      ORDER BY t.created_at DESC,t.ticket_id DESC LIMIT p_limit OFFSET p_offset;
END;
$support_staff$;

-- Minimal support management; one response, no chat thread or external delivery.
-- A stale expected status or updated timestamp is rejected. Resolved tickets cannot be overwritten in this draft.
CREATE FUNCTION public.ravdic_update_support_ticket(
    p_ticket_id uuid,p_expected_status text,p_expected_updated_at timestamptz,p_new_status text,p_staff_reply text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $support_update$
DECLARE
    a uuid := auth.uid();
    prior public.ravdic_support_tickets%ROWTYPE;
    next_reply text;
    revision_time timestamptz;
BEGIN
    IF a IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
       OR public.ravdic_has_permission('support.manage') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
    END IF;
    IF p_ticket_id IS NULL OR p_expected_status IS NULL OR p_expected_updated_at IS NULL OR p_new_status IS NULL
       OR p_expected_status NOT IN ('open','in_progress','resolved')
       OR p_new_status NOT IN ('in_progress','resolved')
       OR (p_staff_reply IS NOT NULL AND (char_length(p_staff_reply)>4000 OR char_length(btrim(p_staff_reply))<1)) THEN
        RAISE EXCEPTION 'Invalid support update' USING ERRCODE='22023';
    END IF;
    SELECT * INTO prior FROM public.ravdic_support_tickets WHERE ticket_id=p_ticket_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found' USING ERRCODE='22023'; END IF;
    IF prior.status IS DISTINCT FROM p_expected_status OR prior.updated_at IS DISTINCT FROM p_expected_updated_at THEN
        RAISE EXCEPTION 'Ticket status changed; reload' USING ERRCODE='22023';
    END IF;
    IF prior.status='resolved' THEN
        RAISE EXCEPTION 'Resolved ticket is closed' USING ERRCODE='22023';
    END IF;
    next_reply := coalesce(btrim(p_staff_reply),prior.staff_reply);
    IF p_new_status='resolved' AND next_reply IS NULL THEN
        RAISE EXCEPTION 'A reply is required to resolve the ticket' USING ERRCODE='22023';
    END IF;
    IF prior.status=p_new_status AND prior.staff_reply IS NOT DISTINCT FROM next_reply THEN RETURN false; END IF;
    revision_time := greatest(clock_timestamp(),prior.updated_at+interval '1 microsecond');
    UPDATE public.ravdic_support_tickets
      SET status=p_new_status,staff_reply=next_reply,updated_at=revision_time,
          resolved_at=CASE WHEN p_new_status='resolved' THEN revision_time ELSE NULL END
      WHERE ticket_id=p_ticket_id;
    -- Audit only successful administrative mutation; never include private text.
    PERFORM public.ravdic_write_audit_event(a,'support.ticket_update','support_ticket',p_ticket_id::text,'success',
      jsonb_build_object('previous_status',prior.status,'new_status',p_new_status));
    RETURN true;
END;
$support_update$;

REVOKE ALL ON FUNCTION public.ravdic_create_support_ticket(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ravdic_get_my_support_tickets(integer,integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ravdic_get_support_tickets(text,integer,integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ravdic_update_support_ticket(uuid,text,timestamptz,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ravdic_create_support_ticket(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_get_my_support_tickets(integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_get_support_tickets(text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ravdic_update_support_ticket(uuid,text,timestamptz,text,text) TO authenticated;

COMMIT;
