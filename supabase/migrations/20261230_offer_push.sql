-- =====================================================================================================================
-- Offer notifications («إدارة الكوبونات والخصم»): a push for every offer that is on, apart from the cart reminders.
--
--   • one hour after an offer becomes live: «عرض مهم: <اسم العرض> — <ما يفعله>»
--   • then every 12 hours (at 13 h, 25 h and 37 h after it went live), for two days from activation: four in all, twice a day
--   • each one only while the offer is still on (active, started, not ended), for the app (channel all / app), once per customer
--   • only to devices that said yes to the promotional notifications (push_devices.discover_enabled, the same consent as the daily
--     «what is new» and «a favourite is back»; the settings switch now reads «الجديد والعروض والمفضّلة»)
--   • a tap opens the books of that offer in the app (data: { openOffers: true, offerId })
--
-- «Live from» is the moment the offer was SWITCHED ON (a small trigger records it in push_offer_activations: when an offer is made
-- active, or turned from off to on), but never before its own start (starts_at). So an offer made days ago and switched on today
-- gets its four notifications from today, and switching it off and on again starts a new round.
--
-- Uses the push queue that is already on the database (push_outbox → push-dispatch, see 2026-11-push-notifications.sql): only the kind
-- list of the queue grows by one word and one function + one cron job are added. push_claim_batch and the Edge Function need NO change
-- (an unknown kind is sent as the row says it, on the «discover» channel). Additive. Apply after review.
-- =====================================================================================================================

-- ── 1) the queue accepts the kind «offer» ───────────────────────────────────────────────────────────────────────────────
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
    CHECK (kind IN ('order', 'review', 'restock', 'daily', 'offer'));
END $$;

-- ── 2) when an offer went live ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.push_offer_activations (
  offer_id     uuid        PRIMARY KEY REFERENCES public.discount_offers(id) ON DELETE CASCADE,
  activated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.push_offer_activations ENABLE ROW LEVEL SECURITY;   -- no policy: only the functions touch it
REVOKE ALL ON public.push_offer_activations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_push_offer_activation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  BEGIN
    IF NEW.is_active AND (TG_OP = 'INSERT' OR OLD.is_active IS DISTINCT FROM TRUE) THEN
      INSERT INTO public.push_offer_activations (offer_id, activated_at) VALUES (NEW.id, now())
      ON CONFLICT (offer_id) DO UPDATE SET activated_at = now();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'offer activation note skipped: %', SQLERRM;   -- never let this stop an offer from being saved
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_push_offer_activation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_push_offer_activation ON public.discount_offers;
CREATE TRIGGER trg_push_offer_activation AFTER INSERT OR UPDATE OF is_active ON public.discount_offers
  FOR EACH ROW EXECUTE FUNCTION public.trg_push_offer_activation();

-- ── 3) what is due now ──────────────────────────────────────────────────────────────────────────────────────────────────
-- Runs every 10 minutes. Slot n (0..3) of an offer is due 1 hour + n × 12 hours after it went live, and is picked up within 6 hours
-- of that (so a late run, or the day this is applied, never sends a pile of old ones). push_enqueue's dedupe key makes each
-- (offer, slot, customer) happen once however many times this runs.
CREATE OR REPLACE FUNCTION public.push_enqueue_offers() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o record; r record; slot integer; due timestamptz; n integer := 0;
  head_ar text; head_en text; ends_ar text; ends_en text;
  t_ar text; b_ar text; t_en text; b_en text;
BEGIN
  FOR o IN
    SELECT d.id, d.name, d.kind, d.value, d.buy_qty, d.get_qty, d.get_discount, d.country_id, d.ends_at,
           GREATEST(COALESCE(d.starts_at, '-infinity'::timestamptz), COALESCE(a.activated_at, d.created_at)) AS live_from
      FROM public.discount_offers d
      LEFT JOIN public.push_offer_activations a ON a.offer_id = d.id
     WHERE d.is_active
       AND d.channel IN ('all', 'app')
       AND (d.ends_at IS NULL OR d.ends_at > now())
  LOOP
    CONTINUE WHEN o.live_from > now() OR now() >= o.live_from + interval '2 days';
    FOR slot IN 0..3 LOOP
      due := o.live_from + interval '1 hour' + slot * interval '12 hours';
      CONTINUE WHEN now() < due OR now() >= due + interval '6 hours';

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
        IF public.push_enqueue(r.user_id, 'offer', 'discover', 'offer:' || o.id || ':' || extract(epoch FROM o.live_from)::bigint || ':' || slot || ':' || r.user_id,
                               t_ar, b_ar, t_en, b_en, jsonb_build_object('openOffers', true, 'offerId', o.id)) THEN
          n := n + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  IF n > 0 THEN PERFORM public.push_kick(); END IF;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.push_enqueue_offers() FROM PUBLIC, anon, authenticated;

-- ── 4) the schedule ─────────────────────────────────────────────────────────────────────────────────────────────────────
SELECT cron.schedule('push-offers', '*/10 * * * *', $$ SELECT public.push_enqueue_offers(); $$);
