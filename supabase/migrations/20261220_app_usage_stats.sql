-- How many customers use the mobile app, for the dashboard home and «إدارة العملاء».
--
-- Nothing in `profiles` says where a customer signed up, so this counts who has been SEEN in the app instead: a login session whose
-- client is the app's own HTTP stack (Android: okhttp, iPhone: the app's name «daralfth»; the website's sessions come from a browser),
-- or a phone registered for notifications (push_devices). Only customers (role = 'user') are counted; staff who try the app are
-- reported on their own (with their platforms) so they never inflate the number.
--
-- The count is a floor, not an exact figure: a session disappears when the customer signs out or it expires, and a customer who
-- refused notifications and signed out leaves nothing behind. Exact numbers need the app itself to record its platform, in a later build.
--
-- Additive: one new read-only function (SECURITY DEFINER because it reads auth.sessions; it answers admins only, and returns totals
-- only, never a name, email or id). No table, row or existing function is touched.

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
           false AS via_push
      FROM auth.sessions s
     WHERE s.user_id IS NOT NULL
       AND s.user_agent ~* '^(okhttp|daralfth)'
    UNION ALL
    SELECT d.user_id, d.platform, COALESCE(d.updated_at, d.created_at), true
      FROM public.push_devices d
     WHERE d.user_id IS NOT NULL
       AND d.platform IN ('android', 'ios')
  ),
  per_user AS (
    SELECT user_id,
           bool_or(platform = 'android') AS android,
           bool_or(platform = 'ios')     AS ios,
           bool_or(via_push)             AS push,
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
    'customers_total', (SELECT count(*) FROM public.profiles WHERE role = 'user'),
    'app_customers',   (SELECT count(*) FROM app_customers),
    'android',         (SELECT count(*) FROM app_customers WHERE android),
    'ios',             (SELECT count(*) FROM app_customers WHERE ios),
    'both',            (SELECT count(*) FROM app_customers WHERE android AND ios),
    'active_7d',       (SELECT count(*) FROM app_customers WHERE last_at >= now() - interval '7 days'),
    'active_30d',      (SELECT count(*) FROM app_customers WHERE last_at >= now() - interval '30 days'),
    'new_30d',         (SELECT count(*) FROM app_customers WHERE joined_at >= now() - interval '30 days'),
    'notifications',   (SELECT count(*) FROM app_customers WHERE push),
    'staff_in_app',    (SELECT count(*) FROM staff),
    'staff_android',   (SELECT count(*) FROM staff WHERE android),
    'staff_ios',       (SELECT count(*) FROM staff WHERE ios),
    'generated_at',    now()
  ) INTO result;

  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.app_usage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_usage_stats() TO authenticated;
