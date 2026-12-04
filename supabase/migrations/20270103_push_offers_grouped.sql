-- =====================================================================================================================
-- Offer notifications: ONE notification per customer per run (not one per offer), and none while people sleep.
--
-- What happened (2026-12-05): seven «عروض نهاية العام» offers all started at 00:00 Cairo. push_enqueue_offers() sent a notification per offer,
-- so each of the 12 customers with the app got SEVEN notifications in the same second, at 01:00 at night (60 minutes after the start, the
-- «first» delay of push_settings). The same would repeat at +12 h, +24 h and +36 h («the offer is still on»): 28 notifications per customer.
--
-- What this does (the settings the dashboard controls — first delay, repeat hours, days — keep meaning exactly what they meant):
--   1. When several offers are due for a customer in the same run, they go out as ONE notification («عروض مهمة 🎁»: two names and how many
--      more); the tap opens the offers list (data {openOffers: true, offerIds}: the app already opens «all offers» for it, no new build).
--      When only one is due, the notification is the same as before (same words, same key).
--   2. Nothing goes out between 22:00 and 09:00 Cairo: a notification that falls in that time is kept and sent at 09:00 (send_after).
--   3. push_offer_sent notes every (customer, offer, round) already announced, so a round is never announced twice, whether it went out alone
--      or inside a group. What was already sent before this migration is noted from the queue, so nothing is announced again.
-- Additive: one table, one helper, one function replaced. No notification row is changed.
-- =====================================================================================================================

CREATE TABLE IF NOT EXISTS public.push_offer_sent (
  user_id    uuid        NOT NULL,
  offer_id   uuid        NOT NULL,
  live_epoch bigint      NOT NULL,
  slot       integer     NOT NULL,
  sent_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, offer_id, live_epoch, slot)
);
ALTER TABLE public.push_offer_sent ENABLE ROW LEVEL SECURITY;   -- no policy: only the function below touches it
REVOKE ALL ON public.push_offer_sent FROM PUBLIC, anon, authenticated;

-- what was already announced before this migration
INSERT INTO public.push_offer_sent (user_id, offer_id, live_epoch, slot)
SELECT o.user_id, split_part(o.dedupe_key, ':', 2)::uuid, split_part(o.dedupe_key, ':', 3)::bigint, split_part(o.dedupe_key, ':', 4)::integer
  FROM public.push_outbox o
 WHERE o.kind = 'offer' AND o.dedupe_key ~ '^offer:[0-9a-f-]{36}:[0-9]+:[0-9]+:'
ON CONFLICT DO NOTHING;

-- the time a notification may go out: as asked when it is between 09:00 and 22:00 Cairo, else the next 09:00
CREATE OR REPLACE FUNCTION public.push_window_open(p_ts timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN extract(hour FROM p_ts AT TIME ZONE 'Africa/Cairo') BETWEEN 9 AND 21 THEN p_ts
    WHEN extract(hour FROM p_ts AT TIME ZONE 'Africa/Cairo') < 9
      THEN (date_trunc('day', p_ts AT TIME ZONE 'Africa/Cairo') + interval '9 hours') AT TIME ZONE 'Africa/Cairo'
    ELSE (date_trunc('day', p_ts AT TIME ZONE 'Africa/Cairo') + interval '1 day 9 hours') AT TIME ZONE 'Africa/Cairo'
  END
$$;

-- «عرضين», «5 عروض», «11 عرضًا»
CREATE OR REPLACE FUNCTION public.push_offers_phrase_ar(n integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN n = 1 THEN 'عرض واحد' WHEN n = 2 THEN 'عرضين' WHEN n BETWEEN 3 AND 10 THEN n || ' عروض' ELSE n || ' عرضًا' END
$$;

CREATE OR REPLACE FUNCTION public.push_enqueue_offers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s public.push_settings;
  o record; r record; p record;
  slot integer; slots integer; due timestamptz; n integer := 0;
  v_first interval; v_repeat interval; v_days interval; v_grace interval;
  head_ar text; head_en text; ends_ar text; ends_en text;
  v_send timestamptz; v_live bigint;
  items jsonb := '[]'::jsonb;
  ids uuid[]; lives bigint[]; slts integer[]; lines_ar text[]; lines_en text[]; cnt integer;
  t_ar text; b_ar text; t_en text; b_en text; k text; d jsonb;
BEGIN
  SELECT * INTO s FROM public.push_settings WHERE id = 1;
  IF FOUND AND NOT s.offers_enabled THEN RETURN 0; END IF;
  v_first  := make_interval(mins  => COALESCE(s.offers_first_minutes, 60));
  v_repeat := make_interval(hours => COALESCE(s.offers_repeat_hours, 12));
  v_days   := make_interval(days  => COALESCE(s.offers_days, 2));
  v_grace  := LEAST(interval '6 hours', v_repeat / 2);
  slots    := GREATEST(1, floor(extract(epoch FROM (v_days - v_first)) / extract(epoch FROM v_repeat))::integer + 1);
  v_send   := public.push_window_open(now());

  -- 1) every (offer, round) that is due in this run
  FOR o IN
    SELECT d2.id, d2.name, d2.kind, d2.value, d2.buy_qty, d2.get_qty, d2.get_discount, d2.country_id, d2.ends_at,
           GREATEST(COALESCE(d2.starts_at, '-infinity'::timestamptz), COALESCE(a.activated_at, d2.created_at)) AS live_from
      FROM public.discount_offers d2
      LEFT JOIN public.push_offer_activations a ON a.offer_id = d2.id
     WHERE d2.is_active
       AND d2.channel IN ('all', 'app')
       AND (d2.ends_at IS NULL OR d2.ends_at > now())
  LOOP
    CONTINUE WHEN o.live_from > now() OR now() >= o.live_from + v_days;
    v_live := extract(epoch FROM o.live_from)::bigint;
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

      items := items || jsonb_build_object(
        'offer_id', o.id, 'name', o.name, 'country_id', o.country_id, 'slot', slot, 'live', v_live,
        'line_ar', '«' || o.name || '» — ' || head_ar || ends_ar,
        'line_en', '"' || o.name || '" — ' || head_en || ends_en);
    END LOOP;
  END LOOP;

  IF jsonb_array_length(items) = 0 THEN RETURN 0; END IF;

  -- 2) one notification per customer: what is due for him and was not announced yet
  FOR r IN
    SELECT DISTINCT dv.user_id, pr.country_id
      FROM public.push_devices dv
      JOIN public.profiles pr ON pr.id = dv.user_id
     WHERE dv.discover_enabled
  LOOP
    ids := '{}'; lives := '{}'; slts := '{}'; lines_ar := '{}'; lines_en := '{}';
    FOR p IN
      SELECT (e->>'offer_id')::uuid AS offer_id, (e->>'live')::bigint AS live, (e->>'slot')::integer AS slot,
             e->>'line_ar' AS line_ar, e->>'line_en' AS line_en
        FROM jsonb_array_elements(items) e
       WHERE ((e->>'country_id') IS NULL OR r.country_id IS NULL OR r.country_id = (e->>'country_id')::uuid)
         AND NOT EXISTS (SELECT 1 FROM public.push_offer_sent x
                          WHERE x.user_id = r.user_id AND x.offer_id = (e->>'offer_id')::uuid
                            AND x.live_epoch = (e->>'live')::bigint AND x.slot = (e->>'slot')::integer)
         AND NOT EXISTS (SELECT 1 FROM public.push_outbox ob
                          WHERE ob.dedupe_key = 'offer:' || (e->>'offer_id') || ':' || (e->>'live') || ':' || (e->>'slot') || ':' || r.user_id)
       ORDER BY e->>'name', e->>'offer_id'
    LOOP
      ids := ids || p.offer_id; lives := lives || p.live; slts := slts || p.slot;
      lines_ar := lines_ar || p.line_ar; lines_en := lines_en || p.line_en;
    END LOOP;

    cnt := COALESCE(array_length(ids, 1), 0);
    CONTINUE WHEN cnt = 0;

    IF cnt = 1 THEN
      -- one offer: the same words and the same key as before
      IF slts[1] = 0 THEN
        t_ar := 'عرض مهم 🎁';          b_ar := 'فيه عرض مهم: ' || lines_ar[1];
        t_en := 'Important offer 🎁';  b_en := 'Important offer: ' || lines_en[1];
      ELSE
        t_ar := 'العرض لسه شغّال 🎁';   b_ar := lines_ar[1];
        t_en := 'The offer is still on 🎁'; b_en := lines_en[1];
      END IF;
      k := 'offer:' || ids[1] || ':' || lives[1] || ':' || slts[1] || ':' || r.user_id;
      d := jsonb_build_object('openOffers', true, 'offerId', ids[1]);
    ELSE
      -- several: one notification, the first two by name and how many more
      IF (SELECT bool_and(x > 0) FROM unnest(slts) AS x) THEN
        t_ar := 'العروض لسه شغّالة 🎁';  t_en := 'The offers are still on 🎁';
      ELSE
        t_ar := 'عروض مهمة 🎁';          t_en := 'Important offers 🎁';
      END IF;
      b_ar := 'فيه ' || public.push_offers_phrase_ar(cnt) || ': ' || lines_ar[1] || '، ' || lines_ar[2]
              || CASE WHEN cnt > 2 THEN '، و' || public.push_offers_phrase_ar(cnt - 2) || ' كمان' ELSE '' END;
      b_en := cnt || ' offers: ' || lines_en[1] || ', ' || lines_en[2]
              || CASE WHEN cnt > 2 THEN ', and ' || (cnt - 2) || ' more' ELSE '' END;
      k := 'offers:' || r.user_id || ':' || (SELECT md5(string_agg(u.i || ':' || u.l || ':' || u.s, ',' ORDER BY u.i, u.l, u.s)) FROM unnest(ids, lives, slts) AS u(i, l, s));
      d := jsonb_build_object('openOffers', true, 'offerIds', to_jsonb(ids));
    END IF;

    IF public.push_enqueue(r.user_id, 'offer', 'discover', k, t_ar, b_ar, t_en, b_en, d, v_send) THEN
      n := n + 1;
    END IF;
    INSERT INTO public.push_offer_sent (user_id, offer_id, live_epoch, slot)
    SELECT r.user_id, u.i, u.l, u.s FROM unnest(ids, lives, slts) AS u(i, l, s)
    ON CONFLICT DO NOTHING;
  END LOOP;

  IF n > 0 THEN PERFORM public.push_kick(); END IF;
  RETURN n;
END $function$;
