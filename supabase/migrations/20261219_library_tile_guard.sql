-- The e-library tile (a home block of kind 'library-tile', website only): the guard that checks every home_layout row now also
-- knows this kind. A tile is keyed block:<id>, has an object config and, inside it, a `tile` object whose choices are only the
-- ones the dashboard offers: a shape, a size, a weight, an alignment, an icon and its side, a font, colours (a house colour's
-- name or #rrggbb), an https picture and a link that is a page of the app. Words are limited like a promo's. Additive: only this
-- function is replaced (CREATE OR REPLACE keeps its trigger and grants); no row is touched.

CREATE OR REPLACE FUNCTION public.home_layout_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  cc    text[];
  ids   jsonb;
  clean jsonb;
  v     text;
  look  jsonb;
  tile  jsonb;
  k     text;
BEGIN
  IF NEW.countries IS NOT NULL THEN
    SELECT array_agg(DISTINCT upper(btrim(c)) ORDER BY upper(btrim(c))) INTO cc FROM unnest(NEW.countries) AS c WHERE btrim(c) <> '';
    IF cc IS NULL THEN
      NEW.countries := NULL;
    ELSIF EXISTS (SELECT 1 FROM unnest(cc) AS c WHERE c !~ '^[A-Z]{2}$') THEN
      RAISE EXCEPTION 'bad country code' USING ERRCODE = '22023';
    ELSE
      NEW.countries := cc;
    END IF;
  END IF;

  IF NEW.kind IN ('book-shelf', 'filter-shelf', 'promo', 'library-tile') THEN
    IF NEW.section_key NOT LIKE 'block:%' THEN
      RAISE EXCEPTION 'a % block is keyed block:<id>', NEW.kind USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(NEW.config) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'config must be an object' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF jsonb_typeof(NEW.config) = 'object' AND NEW.config ? 'look' THEN
    look := NEW.config -> 'look';
    IF jsonb_typeof(look) <> 'object' THEN
      RAISE EXCEPTION 'look must be an object' USING ERRCODE = '22023';
    END IF;
    IF look ? 'layout' AND coalesce(look ->> 'layout', '') NOT IN ('rail', 'grid') THEN
      RAISE EXCEPTION 'layout must be rail or grid' USING ERRCODE = '22023';
    END IF;
    IF look ? 'background' AND coalesce(look ->> 'background', '') NOT IN ('none', 'soft', 'mint') THEN
      RAISE EXCEPTION 'background must be none, soft or mint' USING ERRCODE = '22023';
    END IF;
    IF look ? 'divider' AND coalesce(look ->> 'divider', '') NOT IN ('auto', 'none') THEN
      RAISE EXCEPTION 'divider must be auto or none' USING ERRCODE = '22023';
    END IF;
    IF look ? 'link_hidden' AND jsonb_typeof(look -> 'link_hidden') <> 'boolean' THEN
      RAISE EXCEPTION 'link_hidden must be true or false' USING ERRCODE = '22023';
    END IF;
    IF look ? 'link_label' AND (jsonb_typeof(look -> 'link_label') <> 'string' OR char_length(look ->> 'link_label') > 24) THEN
      RAISE EXCEPTION 'link text is too long' USING ERRCODE = '22023';
    END IF;
    IF look ? 'link_url' AND (jsonb_typeof(look -> 'link_url') <> 'string' OR (look ->> 'link_url') !~ '^/($|[^/])') THEN
      RAISE EXCEPTION 'the link must be a page inside the app (starts with /)' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NEW.kind = 'book-shelf' THEN
    ids := coalesce(NEW.config -> 'product_ids', '[]'::jsonb);
    IF jsonb_typeof(ids) <> 'array' OR jsonb_array_length(ids) > 40 THEN
      RAISE EXCEPTION 'a hand-picked shelf holds up to 40 books' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(ids) AS e
      WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) THEN
      RAISE EXCEPTION 'product_ids must be book ids' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(d.id) ORDER BY d.ord), '[]'::jsonb) INTO clean
    FROM (
      SELECT lower(s.id) AS id, min(s.ord) AS ord
      FROM (SELECT e.value #>> '{}' AS id, e.ordinality AS ord FROM jsonb_array_elements(ids) WITH ORDINALITY AS e) AS s
      GROUP BY lower(s.id)
    ) AS d;
    NEW.config := jsonb_set(NEW.config, '{product_ids}', clean);
  ELSIF NEW.kind = 'filter-shelf' THEN
    IF coalesce(NEW.config ->> 'source', '') NOT IN ('newest', 'offers', 'ebooks') THEN
      RAISE EXCEPTION 'source must be newest, offers or ebooks' USING ERRCODE = '22023';
    END IF;
  ELSIF NEW.kind = 'promo' THEN
    IF btrim(coalesce(NEW.title_ar, '')) = '' AND btrim(coalesce(NEW.subtitle_ar, '')) = '' AND btrim(coalesce(NEW.config ->> 'image_url', '')) = '' THEN
      RAISE EXCEPTION 'a promo strip needs words or a picture' USING ERRCODE = '22023';
    END IF;
    IF char_length(coalesce(NEW.title_ar, '')) > 120 OR char_length(coalesce(NEW.subtitle_ar, '')) > 400 THEN
      RAISE EXCEPTION 'promo text is too long' USING ERRCODE = '22023';
    END IF;
    v := btrim(coalesce(NEW.config ->> 'image_url', ''));
    IF v <> '' AND v !~ '^https://' THEN RAISE EXCEPTION 'the picture must be an https address' USING ERRCODE = '22023'; END IF;
    v := btrim(coalesce(NEW.config ->> 'link_url', ''));
    IF v <> '' AND v !~ '^/($|[^/])' THEN RAISE EXCEPTION 'the link must be a page inside the app (starts with /)' USING ERRCODE = '22023'; END IF;
    IF char_length(coalesce(NEW.config ->> 'button_label', '')) > 40 THEN RAISE EXCEPTION 'button text is too long' USING ERRCODE = '22023'; END IF;
    IF coalesce(NEW.config ->> 'tone', 'light') NOT IN ('light', 'brand', 'dark') THEN RAISE EXCEPTION 'tone must be light, brand or dark' USING ERRCODE = '22023'; END IF;
  ELSIF NEW.kind = 'library-tile' THEN
    IF char_length(coalesce(NEW.title_ar, '')) > 80 OR char_length(coalesce(NEW.subtitle_ar, '')) > 200 THEN
      RAISE EXCEPTION 'tile text is too long' USING ERRCODE = '22023';
    END IF;
    IF NEW.config ? 'tile' THEN
      tile := NEW.config -> 'tile';
      IF jsonb_typeof(tile) <> 'object' THEN RAISE EXCEPTION 'tile must be an object' USING ERRCODE = '22023'; END IF;
      IF tile ? 'shape' AND coalesce(tile ->> 'shape', '') NOT IN ('banner', 'square', 'compact') THEN RAISE EXCEPTION 'tile shape must be banner, square or compact' USING ERRCODE = '22023'; END IF;
      IF tile ? 'size' AND coalesce(tile ->> 'size', '') NOT IN ('sm', 'md', 'lg') THEN RAISE EXCEPTION 'tile size must be sm, md or lg' USING ERRCODE = '22023'; END IF;
      IF tile ? 'weight' AND coalesce(tile ->> 'weight', '') NOT IN ('regular', 'bold') THEN RAISE EXCEPTION 'tile weight must be regular or bold' USING ERRCODE = '22023'; END IF;
      IF tile ? 'font' AND coalesce(tile ->> 'font', '') NOT IN ('display', 'text') THEN RAISE EXCEPTION 'tile font must be display or text' USING ERRCODE = '22023'; END IF;
      IF tile ? 'align' AND coalesce(tile ->> 'align', '') NOT IN ('start', 'center', 'end') THEN RAISE EXCEPTION 'tile align must be start, center or end' USING ERRCODE = '22023'; END IF;
      IF tile ? 'icon' AND coalesce(tile ->> 'icon', '') NOT IN ('phone', 'book', 'reader', 'library', 'logo', 'image', 'none') THEN RAISE EXCEPTION 'unknown tile icon' USING ERRCODE = '22023'; END IF;
      IF tile ? 'icon_side' AND coalesce(tile ->> 'icon_side', '') NOT IN ('start', 'end') THEN RAISE EXCEPTION 'tile icon side must be start or end' USING ERRCODE = '22023'; END IF;
      FOREACH k IN ARRAY ARRAY['bg', 'fg', 'border'] LOOP
        IF tile ? k AND NOT (coalesce(tile ->> k, '') ~ '^#[0-9a-fA-F]{6}$' OR coalesce(tile ->> k, '') IN ('navy', 'teal', 'green', 'mint', 'night', 'white', 'surface', 'text')) THEN
          RAISE EXCEPTION 'tile colour % must be a house colour or #rrggbb', k USING ERRCODE = '22023';
        END IF;
      END LOOP;
      v := btrim(coalesce(tile ->> 'icon_image_url', ''));
      IF v <> '' AND v !~ '^https://' THEN RAISE EXCEPTION 'the tile picture must be an https address' USING ERRCODE = '22023'; END IF;
      v := btrim(coalesce(tile ->> 'link_url', ''));
      IF v <> '' AND v !~ '^/($|[^/])' THEN RAISE EXCEPTION 'the tile link must be a page inside the app (starts with /)' USING ERRCODE = '22023'; END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
