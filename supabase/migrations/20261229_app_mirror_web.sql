-- Stage 1. File only: owner applies after review. Requires 20261205_control_publish_history.
BEGIN;
ALTER TABLE public.app_control ADD COLUMN IF NOT EXISTS mirror_web boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.control_save(
  p_scope text, p_expected timestamptz, p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_current timestamptz;
BEGIN
  IF p_expected IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid control save' USING ERRCODE = '22023';
  END IF;
  IF p_scope IN ('appearance_look', 'appearance_display') THEN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
    SELECT updated_at INTO v_current FROM public.storefront_appearance WHERE id = 1 FOR UPDATE;
    IF v_current IS DISTINCT FROM p_expected THEN
      RAISE EXCEPTION 'Settings were changed in another tab. Reload before saving.' USING ERRCODE = '40001';
    END IF;
    IF p_scope = 'appearance_look' THEN
      UPDATE public.storefront_appearance SET
        pattern_strength = (p_payload->>'pattern_strength')::smallint,
        strip_arrangement = p_payload->>'strip_arrangement',
        home_sections = p_payload->'home_sections',
        button_styles = p_payload->'button_styles'
      WHERE id = 1;
    ELSE
      UPDATE public.storefront_appearance SET display = p_payload->'display' WHERE id = 1;
    END IF;
  ELSIF p_scope = 'app_control' THEN
    IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
    SELECT updated_at INTO v_current FROM public.app_control WHERE id = 1 FOR UPDATE;
    IF v_current IS DISTINCT FROM p_expected THEN
      RAISE EXCEPTION 'Settings were changed in another tab. Reload before saving.' USING ERRCODE = '40001';
    END IF;
    UPDATE public.app_control SET
      maintenance = p_payload->'maintenance',
      update_policy = p_payload->'update_policy',
      popup = p_payload->'popup',
      mirror_web = CASE WHEN p_payload ? 'mirror_web' THEN (p_payload->>'mirror_web')::boolean ELSE mirror_web END
    WHERE id = 1;
  ELSE
    RAISE EXCEPTION 'Unsupported control scope' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.control_save(text, timestamptz, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.control_save(text, timestamptz, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.control_restore(p_history_id bigint, p_expected timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_history public.control_publish_history%ROWTYPE;
  v_current timestamptz;
  v_appearance public.storefront_appearance%ROWTYPE;
  v_app public.app_control%ROWTYPE;
BEGIN
  SELECT * INTO v_history FROM public.control_publish_history WHERE id = p_history_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'History entry is unavailable' USING ERRCODE = '42501'; END IF;
  IF p_expected IS NULL THEN RAISE EXCEPTION 'Expected revision is required' USING ERRCODE = '22023'; END IF;
  IF v_history.scope = 'appearance' THEN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
    SELECT updated_at INTO v_current FROM public.storefront_appearance WHERE id = 1 FOR UPDATE;
    IF v_current IS DISTINCT FROM p_expected THEN
      RAISE EXCEPTION 'Settings were changed in another tab. Reload before restoring.' USING ERRCODE = '40001';
    END IF;
    SELECT * INTO v_appearance FROM jsonb_populate_record(NULL::public.storefront_appearance, v_history.snapshot);
    UPDATE public.storefront_appearance SET
      pattern_strength = v_appearance.pattern_strength,
      strip_arrangement = v_appearance.strip_arrangement,
      home_sections = v_appearance.home_sections,
      button_styles = v_appearance.button_styles,
      display = v_appearance.display
    WHERE id = 1;
  ELSIF v_history.scope = 'app_control' THEN
    IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
    SELECT updated_at INTO v_current FROM public.app_control WHERE id = 1 FOR UPDATE;
    IF v_current IS DISTINCT FROM p_expected THEN
      RAISE EXCEPTION 'Settings were changed in another tab. Reload before restoring.' USING ERRCODE = '40001';
    END IF;
    SELECT * INTO v_app FROM jsonb_populate_record(NULL::public.app_control, v_history.snapshot);
    UPDATE public.app_control SET
      maintenance = v_app.maintenance,
      update_policy = v_app.update_policy,
      popup = v_app.popup,
      mirror_web = COALESCE(v_app.mirror_web, false)
    WHERE id = 1;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.control_restore(bigint, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.control_restore(bigint, timestamptz) TO authenticated;

COMMIT;

/*
-- Run separately after applying; all probe changes are rolled back.
BEGIN;
DO $test$
DECLARE v_default text; v_not_null boolean; v_before boolean;
BEGIN
  SELECT column_default, is_nullable = 'NO' INTO v_default, v_not_null
  FROM information_schema.columns WHERE table_schema='public' AND table_name='app_control' AND column_name='mirror_web';
  ASSERT v_not_null AND v_default = 'true', 'mirror_web must default true and be non-null';
  SELECT mirror_web INTO v_before FROM public.app_control WHERE id=1;
  UPDATE public.app_control SET mirror_web = NOT v_before WHERE id=1;
  ASSERT (SELECT mirror_web FROM public.app_control WHERE id=1) = NOT v_before;
  ASSERT NOT has_function_privilege('anon', 'public.control_save(text,timestamptz,jsonb)', 'EXECUTE');
  ASSERT has_function_privilege('authenticated', 'public.control_save(text,timestamptz,jsonb)', 'EXECUTE');
END $test$;
ROLLBACK;
*/
