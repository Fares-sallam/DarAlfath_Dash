-- Abandoned-cart reminders. A signed-in customer's cart is kept on the account (public.saved_carts) so the shop can remind them once,
-- by email, a while after they leave books in it. Everything is OFF until the owner switches it on in the dashboard
-- («إدارة الكوبونات والخصم» ← «تذكير السلة»): public.cart_reminder_settings.enabled starts false, so no email is sent by this file.
--
--   saved_carts            one row per customer (their own cart: id, quantity, price, picture); written only by that customer
--   cart_reminder_settings one row: on/off, the wait, the words of the email, the on-site reminder switch
--   cart_reminder_optouts  customers who pressed «إيقاف التذكيرات» in an email (nobody can read or write it from the browser)
--
-- A reminder goes to a cart that was last changed between `delay_hours` hours and 7 days ago, that has no order after it (paid or
-- not), whose owner has not opted out, and only once per 7 days per customer. It is picked by cart_reminder_claim (which marks the
-- cart as reminded in the same step, so a second run can never send it again), sent by the edge function send-cart-reminders, and
-- started by a cron job that only runs between 09:00 and 22:00 Cairo time. Additive: new tables and functions; no existing row is touched.

-- ── tables ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.saved_carts (
  user_id         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  items           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  item_count      integer     NOT NULL DEFAULT 0 CHECK (item_count >= 0 AND item_count <= 200),
  subtotal        numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  currency        text,
  country_code    text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  reminded_at     timestamptz,
  reminder_status text,
  CONSTRAINT saved_carts_items_is_array CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 200)
);
CREATE INDEX IF NOT EXISTS saved_carts_updated_at_idx ON public.saved_carts (updated_at);

CREATE TABLE IF NOT EXISTS public.cart_reminder_settings (
  id              integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled         boolean NOT NULL DEFAULT false,
  on_site_enabled boolean NOT NULL DEFAULT true,
  delay_hours     integer NOT NULL DEFAULT 24 CHECK (delay_hours BETWEEN 1 AND 168),
  subject         text CHECK (subject IS NULL OR char_length(subject) <= 120),
  headline        text CHECK (headline IS NULL OR char_length(headline) <= 100),
  intro           text CHECK (intro IS NULL OR char_length(intro) <= 400),
  button_label    text CHECK (button_label IS NULL OR char_length(button_label) <= 40),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.cart_reminder_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.cart_reminder_optouts (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── who may touch them ───────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.saved_carts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_reminder_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_reminder_optouts  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.saved_carts, public.cart_reminder_settings, public.cart_reminder_optouts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_carts TO authenticated;
GRANT SELECT, UPDATE ON public.cart_reminder_settings TO authenticated;

DROP POLICY IF EXISTS saved_carts_own ON public.saved_carts;
CREATE POLICY saved_carts_own ON public.saved_carts
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS saved_carts_admin_read ON public.saved_carts;
CREATE POLICY saved_carts_admin_read ON public.saved_carts
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS cart_reminder_settings_admin ON public.cart_reminder_settings;
CREATE POLICY cart_reminder_settings_admin ON public.cart_reminder_settings
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- A customer writes their own cart, but not the reminder fields, and re-saving the same books does not make the cart look newer.
CREATE OR REPLACE FUNCTION public.saved_carts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $fn$
BEGIN
  IF coalesce(auth.role(), '') IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.reminded_at := NULL;
      NEW.reminder_status := NULL;
    ELSE
      NEW.reminded_at := OLD.reminded_at;
      NEW.reminder_status := OLD.reminder_status;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.items = OLD.items THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS saved_carts_guard ON public.saved_carts;
CREATE TRIGGER saved_carts_guard BEFORE INSERT OR UPDATE ON public.saved_carts FOR EACH ROW EXECUTE FUNCTION public.saved_carts_guard();

CREATE OR REPLACE FUNCTION public.cart_reminder_settings_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $fn$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS cart_reminder_settings_touch ON public.cart_reminder_settings;
CREATE TRIGGER cart_reminder_settings_touch BEFORE UPDATE ON public.cart_reminder_settings FOR EACH ROW EXECUTE FUNCTION public.cart_reminder_settings_touch();

-- ── the secret the cron job and the edge function share (made here, never written in a file) ────────────────────────────
DO $s$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'cart_reminder_secret') THEN
    PERFORM vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'cart_reminder_secret', 'shared by the cart reminder cron job and send-cart-reminders');
  END IF;
END
$s$;

-- ── the carts that are due (private: only the functions below and the service role use it) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.cart_reminder_candidates(p_delay_hours integer)
 RETURNS TABLE(user_id uuid)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT c.user_id
    FROM public.saved_carts c
    JOIN auth.users u ON u.id = c.user_id AND u.email IS NOT NULL AND u.email <> ''
   WHERE c.item_count > 0
     AND c.updated_at <= now() - make_interval(hours => p_delay_hours)
     AND c.updated_at >= now() - interval '7 days'
     AND (c.reminded_at IS NULL OR (c.updated_at > c.reminded_at AND c.reminded_at < now() - interval '7 days'))
     AND NOT EXISTS (SELECT 1 FROM public.cart_reminder_optouts o WHERE o.user_id = c.user_id)
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.user_id = c.user_id AND o.created_at >= c.updated_at)
$fn$;

-- Picks up to p_limit due carts, marks them reminded in the same step, and returns what the email needs. Nothing while it is switched off.
CREATE OR REPLACE FUNCTION public.cart_reminder_claim(p_limit integer DEFAULT 20)
 RETURNS TABLE(user_id uuid, email text, customer_name text, items jsonb, item_count integer, subtotal numeric, currency text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE s public.cart_reminder_settings;
BEGIN
  SELECT * INTO s FROM public.cart_reminder_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.enabled THEN RETURN; END IF;
  RETURN QUERY
  WITH picked AS (
    SELECT c.user_id AS uid FROM public.saved_carts c
     WHERE c.user_id IN (SELECT d.user_id FROM public.cart_reminder_candidates(s.delay_hours) d)
     ORDER BY c.updated_at
     LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
       FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.saved_carts c SET reminded_at = now(), reminder_status = 'claimed'
      FROM picked WHERE c.user_id = picked.uid
    RETURNING c.user_id, c.items, c.item_count, c.subtotal, c.currency
  )
  SELECT upd.user_id, u.email::text, coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')::text,
         upd.items, upd.item_count, upd.subtotal, upd.currency
    FROM upd JOIN auth.users u ON u.id = upd.user_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.cart_reminder_done(p_user uuid, p_status text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
  UPDATE public.saved_carts SET reminder_status = left(coalesce(p_status, ''), 200) WHERE user_id = p_user;
$fn$;

CREATE OR REPLACE FUNCTION public.cart_reminder_secret_ok(p_secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT p_secret IS NOT NULL AND p_secret <> ''
     AND p_secret = (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cart_reminder_secret' LIMIT 1)
$fn$;

-- The link in an email that stops the reminders: a signature only the shop can make.
CREATE OR REPLACE FUNCTION public.cart_reminder_token(p_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $fn$
  SELECT encode(hmac(p_user::text, (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cart_reminder_secret' LIMIT 1), 'sha256'), 'hex')
$fn$;

CREATE OR REPLACE FUNCTION public.cart_reminder_unsubscribe(p_user uuid, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $fn$
BEGIN
  IF p_user IS NULL OR p_token IS NULL OR p_token <> public.cart_reminder_token(p_user) THEN RETURN false; END IF;
  INSERT INTO public.cart_reminder_optouts (user_id) VALUES (p_user) ON CONFLICT (user_id) DO NOTHING;
  RETURN true;
END
$fn$;

-- The website asks only this: is the «سلتك مستنياك» strip on? (no table is opened to visitors)
CREATE OR REPLACE FUNCTION public.cart_reminder_on_site()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT coalesce((SELECT on_site_enabled FROM public.cart_reminder_settings WHERE id = 1), false)
$fn$;

-- What the dashboard shows beside the switch (admins only).
CREATE OR REPLACE FUNCTION public.cart_reminder_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE s public.cart_reminder_settings;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.cart_reminder_settings WHERE id = 1;
  RETURN jsonb_build_object(
    'enabled', coalesce(s.enabled, false),
    'carts', (SELECT count(*) FROM public.saved_carts WHERE item_count > 0),
    'waiting', (SELECT count(*) FROM public.cart_reminder_candidates(coalesce(s.delay_hours, 24))),
    'sent_7d', (SELECT count(*) FROM public.saved_carts WHERE reminder_status = 'sent' AND reminded_at > now() - interval '7 days'),
    'errors_7d', (SELECT count(*) FROM public.saved_carts WHERE reminder_status LIKE 'error%' AND reminded_at > now() - interval '7 days'),
    'optouts', (SELECT count(*) FROM public.cart_reminder_optouts)
  );
END
$fn$;

-- The cron job: only when it is switched on, something is due and it is a decent hour in Cairo.
CREATE OR REPLACE FUNCTION public.cart_reminder_kick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE s public.cart_reminder_settings; v_url text; v_secret text; v_hour integer;
BEGIN
  SELECT * INTO s FROM public.cart_reminder_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.enabled THEN RETURN; END IF;
  v_hour := extract(hour FROM (now() AT TIME ZONE 'Africa/Cairo'))::integer;
  IF v_hour < 9 OR v_hour >= 22 THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cart_reminder_candidates(s.delay_hours)) THEN RETURN; END IF;
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'paymob_reconcile_project_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cart_reminder_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url     := v_url || '/functions/v1/send-cart-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cart-secret', v_secret),
    body    := '{}'::jsonb
  );
END
$fn$;

-- ── grants: the private helpers are for the service role only; the website may ask the one yes/no; admins read the stats ──
REVOKE ALL ON FUNCTION public.cart_reminder_candidates(integer), public.cart_reminder_claim(integer), public.cart_reminder_done(uuid, text),
  public.cart_reminder_secret_ok(text), public.cart_reminder_token(uuid), public.cart_reminder_unsubscribe(uuid, text), public.cart_reminder_kick(),
  public.cart_reminder_on_site(), public.cart_reminder_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cart_reminder_candidates(integer), public.cart_reminder_claim(integer), public.cart_reminder_done(uuid, text),
  public.cart_reminder_secret_ok(text), public.cart_reminder_token(uuid), public.cart_reminder_unsubscribe(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cart_reminder_on_site() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cart_reminder_stats() TO authenticated, service_role;

SELECT cron.schedule('cart-reminders', '*/15 * * * *', 'SELECT public.cart_reminder_kick()');
