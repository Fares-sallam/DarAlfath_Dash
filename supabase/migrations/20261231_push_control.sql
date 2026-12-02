-- =====================================================================================================================
-- «التحكم في التطبيق ← الإشعارات»: the dashboard decides the notifications that go to the app.
--
--   1. push_settings (one row): the times of the automatic ones, set from the dashboard
--        • offer notifications: on/off, minutes after the offer goes live to the first one, hours between the next ones, days it lasts
--        • the daily «what is new»: on/off and the hour (Cairo time)
--        • the cart reminders on the phone: on/off and the minutes of each reminder (the app reads them: push_app_settings)
--   2. push_campaign_send(): a notification written by hand («إرسال إشعار»): its words, an offer (or a book) it opens, and when to send
--      (now or later), to every customer who said yes to the promotional notifications; push_campaign_list() / push_campaign_cancel().
--
-- Uses the queue that is already on the database (push_outbox → push-dispatch): the kind list grows by «campaign»; push_enqueue_offers()
-- now reads the settings; the daily job runs every hour and sends only in the chosen hour. The defaults are exactly what runs today
-- (offers: first after 60 minutes, every 12 hours, 2 days; daily at 18:00 Cairo; cart reminders 10 / 60 / 720 / 1440 minutes).
-- Additive; apply after 2026-12-offer-push.sql. Staff with «التحكم في التطبيق» (has_app_control_permission) only.
-- =====================================================================================================================

-- ── 1) the queue accepts the kind «campaign» ────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.push_outbox'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE public.push_outbox DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.push_outbox ADD CONSTRAINT push_outbox_kind_check
    CHECK (kind IN ('order', 'review', 'restock', 'daily', 'offer', 'campaign'));
END $$;

-- ── 2) the settings ─────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.push_settings (
  id                  integer     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  offers_enabled      boolean     NOT NULL DEFAULT true,
  offers_first_minutes integer    NOT NULL DEFAULT 60  CHECK (offers_first_minutes BETWEEN 1 AND 1440),
  offers_repeat_hours integer     NOT NULL DEFAULT 12  CHECK (offers_repeat_hours BETWEEN 1 AND 72),
  offers_days         integer     NOT NULL DEFAULT 2   CHECK (offers_days BETWEEN 1 AND 14),
  daily_enabled       boolean     NOT NULL DEFAULT true,
  daily_hour          smallint    NOT NULL DEFAULT 18  CHECK (daily_hour BETWEEN 0 AND 23),   -- the hour in Cairo time
  cart_enabled        boolean     NOT NULL DEFAULT true,
  cart_minutes        integer[]   NOT NULL DEFAULT '{10,60,720,1440}'
                      CHECK (cardinality(cart_minutes) BETWEEN 1 AND 6),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.push_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.push_settings ENABLE ROW LEVEL SECURITY;   -- no policy: only the functions below touch it
REVOKE ALL ON public.push_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.push_settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.push_settings;
BEGIN
  IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.push_settings WHERE id = 1;
  RETURN to_jsonb(s);
END $$;

-- Saves what the dashboard sends (only the known keys; a wrong value is refused, never half-saved).
CREATE OR REPLACE FUNCTION public.push_settings_save(p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_minutes integer[];
BEGIN
  IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN RAISE EXCEPTION 'Invalid settings' USING ERRCODE = '22023'; END IF;
  IF p_payload ? 'cart_minutes' THEN
    IF jsonb_typeof(p_payload -> 'cart_minutes') <> 'array' OR jsonb_array_length(p_payload -> 'cart_minutes') NOT BETWEEN 1 AND 6 THEN
      RAISE EXCEPTION 'cart_minutes must be 1 to 6 numbers' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(m::integer ORDER BY ord) INTO v_minutes
      FROM jsonb_array_elements_text(p_payload -> 'cart_minutes') WITH ORDINALITY AS t(m, ord);
    IF EXISTS (SELECT 1 FROM unnest(v_minutes) AS m WHERE m < 1 OR m > 10080) THEN
      RAISE EXCEPTION 'each cart reminder is 1 minute to 7 days' USING ERRCODE = '22023';
    END IF;
    -- strictly increasing: each reminder comes after the one before
    IF EXISTS (SELECT 1 FROM generate_subscripts(v_minutes, 1) AS i WHERE i > 1 AND v_minutes[i] <= v_minutes[i - 1]) THEN
      RAISE EXCEPTION 'cart reminders must be in increasing order' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.push_settings SET
    offers_enabled       = COALESCE((p_payload ->> 'offers_enabled')::boolean, offers_enabled),
    offers_first_minutes = COALESCE((p_payload ->> 'offers_first_minutes')::integer, offers_first_minutes),
    offers_repeat_hours  = COALESCE((p_payload ->> 'offers_repeat_hours')::integer, offers_repeat_hours),
    offers_days          = COALESCE((p_payload ->> 'offers_days')::integer, offers_days),
    daily_enabled        = COALESCE((p_payload ->> 'daily_enabled')::boolean, daily_enabled),
    daily_hour           = COALESCE((p_payload ->> 'daily_hour')::smallint, daily_hour),
    cart_enabled         = COALESCE((p_payload ->> 'cart_enabled')::boolean, cart_enabled),
    cart_minutes         = COALESCE(v_minutes, cart_minutes),
    updated_at           = now()
  WHERE id = 1;
END $$;

-- What the APP asks (any customer, signed in or not): only the cart reminders' times, nothing else.
CREATE OR REPLACE FUNCTION public.push_app_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('cart_enabled', s.cart_enabled, 'cart_minutes', to_jsonb(s.cart_minutes))
    FROM public.push_settings s WHERE s.id = 1;
$$;

REVOKE ALL ON FUNCTION public.push_settings_get() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.push_settings_save(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.push_app_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_settings_get() TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_settings_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_app_settings() TO anon, authenticated;

-- ── 3) the offer notifications follow the settings ──────────────────────────────────────────────────────────────────────
-- Same function as 2026-12-offer-push.sql, with the times from push_settings: the first one `offers_first_minutes` after the offer
-- went live, then every `offers_repeat_hours` hours, while `offers_days` days have not passed. A slot is picked up within half the
-- gap to the next one (at most 6 hours), so a late run never sends a pile of old ones and two slots never overlap.
CREATE OR REPLACE FUNCTION public.push_enqueue_offers() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s public.push_settings;
  o record; r record; slot integer; slots integer; due timestamptz; n integer := 0;
  v_first interval; v_repeat interval; v_days interval; v_grace interval;
  head_ar text; head_en text; ends_ar text; ends_en text;
  t_ar text; b_ar text; t_en text; b_en text;
BEGIN
  SELECT * INTO s FROM public.push_settings WHERE id = 1;
  IF FOUND AND NOT s.offers_enabled THEN RETURN 0; END IF;
  v_first  := make_interval(mins  => COALESCE(s.offers_first_minutes, 60));
  v_repeat := make_interval(hours => COALESCE(s.offers_repeat_hours, 12));
  v_days   := make_interval(days  => COALESCE(s.offers_days, 2));
  v_grace  := LEAST(interval '6 hours', v_repeat / 2);
  slots    := GREATEST(1, floor(extract(epoch FROM (v_days - v_first)) / extract(epoch FROM v_repeat))::integer + 1);

  FOR o IN
    SELECT d.id, d.name, d.kind, d.value, d.buy_qty, d.get_qty, d.get_discount, d.country_id, d.ends_at,
           GREATEST(COALESCE(d.starts_at, '-infinity'::timestamptz), COALESCE(a.activated_at, d.created_at)) AS live_from
      FROM public.discount_offers d
      LEFT JOIN public.push_offer_activations a ON a.offer_id = d.id
     WHERE d.is_active
       AND d.channel IN ('all', 'app')
       AND (d.ends_at IS NULL OR d.ends_at > now())
  LOOP
    CONTINUE WHEN o.live_from > now() OR now() >= o.live_from + v_days;
    FOR slot IN 0..slots - 1 LOOP
      due := o.live_from + v_first + slot * v_repeat;
      CONTINUE WHEN now() < due OR now() >= due + v_grace;

      IF o.kind = 'percent' THEN
        head_ar := 'خصم ' || trim_scale(o.value)::text || '٪';
        head_en := trim_scale(o.value)::text || '% off';
      ELSIF o.kind = 'amount' THEN
        head_ar := 'خصم ' || trim_scale(o.value)::text || ' ج.م على كل نسخة';
        head_en := trim_scale(o.value)::text || ' EGP off every copy';
      ELSE
        head_ar := 'اشتري ' || o.buy_qty || ' وخذ ' || o.get_qty ||
                   CASE WHEN COALESCE(o.get_discount, 100) >= 100 THEN ' مجانًا' ELSE ' بخصم ' || trim_scale(o.get_discount)::text || '٪' END;
        head_en := 'Buy ' || o.buy_qty || ', get ' || o.get_qty ||
                   CASE WHEN COALESCE(o.get_discount, 100) >= 100 THEN ' free' ELSE ' at ' || trim_scale(o.get_discount)::text || '% off' END;
      END IF;
      ends_ar := CASE WHEN o.ends_at IS NULL THEN '' ELSE ' (ينتهي ' || to_char(o.ends_at AT TIME ZONE 'Africa/Cairo', 'DD/MM') || ')' END;
      ends_en := CASE WHEN o.ends_at IS NULL THEN '' ELSE ' (ends ' || to_char(o.ends_at AT TIME ZONE 'Africa/Cairo', 'DD/MM') || ')' END;

      IF slot = 0 THEN
        t_ar := 'عرض مهم 🎁';          b_ar := 'فيه عرض مهم: «' || o.name || '» — ' || head_ar || ends_ar;
        t_en := 'Important offer 🎁';  b_en := 'Important offer: "' || o.name || '" — ' || head_en || ends_en;
      ELSE
        t_ar := 'العرض لسه شغّال 🎁';   b_ar := '«' || o.name || '» — ' || head_ar || ends_ar;
        t_en := 'The offer is still on 🎁'; b_en := '"' || o.name || '" — ' || head_en || ends_en;
      END IF;

      FOR r IN
        SELECT DISTINCT d.user_id
          FROM public.push_devices d
          JOIN public.profiles pr ON pr.id = d.user_id
         WHERE d.discover_enabled
           AND (o.country_id IS NULL OR pr.country_id IS NULL OR pr.country_id = o.country_id)
      LOOP
        IF public.push_enqueue(r.user_id, 'offer', 'discover',
                               'offer:' || o.id || ':' || extract(epoch FROM o.live_from)::bigint || ':' || slot || ':' || r.user_id,
                               t_ar, b_ar, t_en, b_en, jsonb_build_object('openOffers', true, 'offerId', o.id)) THEN
          n := n + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  IF n > 0 THEN PERFORM public.push_kick(); END IF;
  RETURN n;
END $$;

-- ── 4) the daily «what is new» at the hour the dashboard chose ─────────────────────────────────────────────────────────
-- The job now runs at the start of every hour and does something only in the chosen Cairo hour (push_enqueue_daily already sends
-- once per customer per day). The clean-up of old queue rows still runs once a day, at 04:00 Cairo.
CREATE OR REPLACE FUNCTION public.push_daily_tick() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s public.push_settings; v_hour integer := extract(hour FROM (now() AT TIME ZONE 'Africa/Cairo'))::integer; n integer := 0;
BEGIN
  SELECT * INTO s FROM public.push_settings WHERE id = 1;
  IF NOT FOUND OR (s.daily_enabled AND s.daily_hour = v_hour) THEN
    n := public.push_enqueue_daily();
  END IF;
  IF v_hour = 4 THEN
    DELETE FROM public.push_outbox WHERE created_at < now() - interval '60 days' AND status IN ('sent', 'skipped', 'failed');
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.push_daily_tick() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('push-daily', '0 * * * *', $$ SELECT public.push_daily_tick(); $$);

-- ── 5) a notification written by hand ───────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.push_campaigns (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
  body       text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 240),
  offer_id   uuid        REFERENCES public.discount_offers(id) ON DELETE SET NULL,
  book_id    uuid        REFERENCES public.products(id) ON DELETE SET NULL,
  send_at    timestamptz NOT NULL,
  queued     integer     NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (offer_id IS NULL OR book_id IS NULL)
);
ALTER TABLE public.push_campaigns ENABLE ROW LEVEL SECURITY;   -- no policy: only the functions below touch it
REVOKE ALL ON public.push_campaigns FROM PUBLIC, anon, authenticated;

-- Writes one pending notification for every customer who said yes to the promotional ones, to go out at `p_send_at` (now when empty;
-- never in the past, never more than 30 days ahead). A tap opens the offer's books, or the book, or just the app.
CREATE OR REPLACE FUNCTION public.push_campaign_send(
  p_title text, p_body text, p_offer_id uuid DEFAULT NULL, p_book_id uuid DEFAULT NULL, p_send_at timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_title text := btrim(COALESCE(p_title, '')); v_body text := btrim(COALESCE(p_body, ''));
  v_when timestamptz := GREATEST(COALESCE(p_send_at, now()), now());
  v_id uuid; v_data jsonb := '{}'::jsonb; r record; n integer := 0;
BEGIN
  IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  IF char_length(v_title) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'title is 1 to 60 characters' USING ERRCODE = '22023'; END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'message is 1 to 240 characters' USING ERRCODE = '22023'; END IF;
  IF p_offer_id IS NOT NULL AND p_book_id IS NOT NULL THEN RAISE EXCEPTION 'an offer or a book, not both' USING ERRCODE = '22023'; END IF;
  IF v_when > now() + interval '30 days' THEN RAISE EXCEPTION 'at most 30 days ahead' USING ERRCODE = '22023'; END IF;
  IF p_offer_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.discount_offers WHERE id = p_offer_id) THEN RAISE EXCEPTION 'unknown offer' USING ERRCODE = '22023'; END IF;
    v_data := jsonb_build_object('openOffers', true, 'offerId', p_offer_id);
  ELSIF p_book_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = p_book_id) THEN RAISE EXCEPTION 'unknown book' USING ERRCODE = '22023'; END IF;
    v_data := jsonb_build_object('bookId', p_book_id);
  END IF;

  INSERT INTO public.push_campaigns (title, body, offer_id, book_id, send_at, created_by)
    VALUES (v_title, v_body, p_offer_id, p_book_id, v_when, auth.uid()) RETURNING id INTO v_id;
  FOR r IN SELECT DISTINCT user_id FROM public.push_devices WHERE discover_enabled LOOP
    IF public.push_enqueue(r.user_id, 'campaign', 'discover', 'campaign:' || v_id || ':' || r.user_id,
                           v_title, v_body, v_title, v_body, v_data, v_when) THEN
      n := n + 1;
    END IF;
  END LOOP;
  UPDATE public.push_campaigns SET queued = n WHERE id = v_id;
  IF v_when <= now() THEN PERFORM public.push_kick(); END IF;
  RETURN jsonb_build_object('id', v_id, 'queued', n, 'send_at', v_when);
END $$;

-- The latest campaigns with how they went (one entry per customer: sent / waiting / failed / skipped).
CREATE OR REPLACE FUNCTION public.push_campaign_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
      SELECT c.id, c.title, c.body, c.offer_id, c.book_id, c.send_at, c.queued, c.created_at,
             (SELECT d.name FROM public.discount_offers d WHERE d.id = c.offer_id) AS offer_name,
             (SELECT p.title FROM public.products p WHERE p.id = c.book_id) AS book_title,
             count(*) FILTER (WHERE o.status = 'sent')    AS sent,
             count(*) FILTER (WHERE o.status IN ('pending', 'sending')) AS waiting,
             count(*) FILTER (WHERE o.status = 'failed')  AS failed,
             count(*) FILTER (WHERE o.status = 'skipped') AS skipped
        FROM public.push_campaigns c
        LEFT JOIN public.push_outbox o ON o.dedupe_key LIKE 'campaign:' || c.id || ':%'
       GROUP BY c.id ORDER BY c.created_at DESC LIMIT 30
    ) x
  ), '[]'::jsonb);
END $$;

-- Stops a scheduled one that has not gone out yet (what is already sent stays sent).
CREATE OR REPLACE FUNCTION public.push_campaign_cancel(p_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT public.has_app_control_permission() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  UPDATE public.push_outbox SET status = 'skipped', last_error = 'cancelled in the dashboard'
   WHERE dedupe_key LIKE 'campaign:' || p_id || ':%' AND status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.push_campaign_send(text, text, uuid, uuid, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.push_campaign_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.push_campaign_cancel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_campaign_send(text, text, uuid, uuid, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_campaign_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_campaign_cancel(uuid) TO authenticated;
