-- The three pure helpers of 20270102 / 20270103 are only called from inside SECURITY DEFINER functions (the audit row trigger and
-- push_enqueue_offers), which run as the owner: nobody else needs to call them through the API. (Applied live right after 20270103.)
REVOKE ALL ON FUNCTION public.audit_record_key(oid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_window_open(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_offers_phrase_ar(integer) FROM PUBLIC, anon, authenticated;
