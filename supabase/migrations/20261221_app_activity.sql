-- Step 2 of «عملاء التطبيق»: the app itself says it was opened, so the count stops depending on login sessions and notification
-- permission (which both vanish), and a customer who SIGNED UP in the app can be told from one who signed up on the website.
--
-- • app_activity: one row per account per platform: which platform, the app version/build, when it was first and last seen, how many
--   times, and whether the account was created in the app. Nothing in it is personal beyond the account id.
-- • record_app_open(platform, version, build): the app calls it when it is opened while signed in (at most about every 30 minutes
--   per phone). SECURITY DEFINER, for the signed-in account only (auth.uid()), and it only writes that account's own row. It does
--   not write more than once per 5 minutes per account and platform, whatever the app sends.
-- • signed_up_in_app is decided ONCE, when a row is first written: true when the account was created in the 15 minutes before the
--   app first reported it (the app reports right after sign-up). An old account that starts using the app is false. A website
--   account opened in the app within 15 minutes of being created would count too: a rare, accepted mistake.
-- • app_usage_stats() (the dashboard cards) now also reads app_activity, and returns two more totals: recorded (customers the app
--   has reported itself) and registered_in_app. Same answer shape as before plus those two; still admins only, totals only.
--
-- Additive: one new table and function, and app_usage_stats() replaced by a superset. No existing table or row is touched.

CREATE TABLE IF NOT EXISTS public.app_activity (
  user_id          uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform         text        NOT NULL CHECK (platform IN ('ios', 'android')),
  app_version      text,
  app_build        text,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_open_at     timestamptz NOT NULL DEFAULT now(),
  opens            integer     NOT NULL DEFAULT 1,
  signed_up_in_app boolean     NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, platform)
);

-- No policy and no grant: only the two SECURITY DEFINER functions touch it.
ALTER TABLE public.app_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_activity FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_app_open(
  p_platform text, p_version text DEFAULT NULL, p_build text DEFAULT NULL
) RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_platform text := CASE WHEN p_platform = 'ios' THEN 'ios' ELSE 'android' END;
  v_version  text := NULLIF(left(regexp_replace(COALESCE(p_version, ''), '[^0-9A-Za-z._+-]', '', 'g'), 32), '');
  v_build    text := NULLIF(left(regexp_replace(COALESCE(p_build,   ''), '[^0-9A-Za-z._+-]', '', 'g'), 32), '');
  v_new      boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(u.created_at >= now() - interval '15 minutes', false)
    INTO v_new
    FROM auth.users u
   WHERE u.id = v_uid;

  INSERT INTO public.app_activity AS a (user_id, platform, app_version, app_build, signed_up_in_app)
  VALUES (v_uid, v_platform, v_version, v_build, COALESCE(v_new, false))
  ON CONFLICT (user_id, platform) DO UPDATE SET
    app_version  = COALESCE(EXCLUDED.app_version, a.app_version),
    app_build    = COALESCE(EXCLUDED.app_build, a.app_build),
    last_open_at = now(),
    opens        = a.opens + 1
  WHERE a.last_open_at <= now() - interval '5 minutes'
     OR a.app_version IS DISTINCT FROM COALESCE(EXCLUDED.app_version, a.app_version);
END
$function$;

REVOKE ALL ON FUNCTION public.record_app_open(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_app_open(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.app_usage_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  WITH seen AS (
    SELECT s.user_id,
           CASE WHEN s.user_agent ~* '^okhttp' THEN 'android' ELSE 'ios' END AS platform,
           COALESCE(s.refreshed_at AT TIME ZONE 'utc', s.updated_at, s.created_at) AS at,
           false AS via_push, false AS reported, false AS signup
      FROM auth.sessions s
     WHERE s.user_id IS NOT NULL
       AND s.user_agent ~* '^(okhttp|daralfth)'
    UNION ALL
    SELECT d.user_id, d.platform, COALESCE(d.updated_at, d.created_at), true, false, false
      FROM public.push_devices d
     WHERE d.user_id IS NOT NULL
       AND d.platform IN ('android', 'ios')
    UNION ALL
    SELECT a.user_id, a.platform, a.last_open_at, false, true, a.signed_up_in_app
      FROM public.app_activity a
  ),
  per_user AS (
    SELECT user_id,
           bool_or(platform = 'android') AS android,
           bool_or(platform = 'ios')     AS ios,
           bool_or(via_push)             AS push,
           bool_or(reported)             AS reported,
           bool_or(signup)               AS signup,
           max(at)                       AS last_at
      FROM seen
     GROUP BY user_id
  ),
  app_customers AS (
    SELECT u.*, p.created_at AS joined_at
      FROM per_user u
      JOIN public.profiles p ON p.id = u.user_id AND p.role = 'user'
  ),
  staff AS (
    SELECT u.*
      FROM per_user u
      JOIN public.profiles p ON p.id = u.user_id AND p.role <> 'user'
  )
  SELECT jsonb_build_object(
    'customers_total',   (SELECT count(*) FROM public.profiles WHERE role = 'user'),
    'app_customers',     (SELECT count(*) FROM app_customers),
    'android',           (SELECT count(*) FROM app_customers WHERE android),
    'ios',               (SELECT count(*) FROM app_customers WHERE ios),
    'both',              (SELECT count(*) FROM app_customers WHERE android AND ios),
    'active_7d',         (SELECT count(*) FROM app_customers WHERE last_at >= now() - interval '7 days'),
    'active_30d',        (SELECT count(*) FROM app_customers WHERE last_at >= now() - interval '30 days'),
    'new_30d',           (SELECT count(*) FROM app_customers WHERE joined_at >= now() - interval '30 days'),
    'notifications',     (SELECT count(*) FROM app_customers WHERE push),
    'recorded',          (SELECT count(*) FROM app_customers WHERE reported),
    'registered_in_app', (SELECT count(*) FROM app_customers WHERE signup),
    'staff_in_app',      (SELECT count(*) FROM staff),
    'staff_android',     (SELECT count(*) FROM staff WHERE android),
    'staff_ios',         (SELECT count(*) FROM staff WHERE ios),
    'generated_at',      now()
  ) INTO result;

  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.app_usage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_usage_stats() TO authenticated;
