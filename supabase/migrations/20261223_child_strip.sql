-- The strip of a page's sub-categories with their pictures (right under the page's name and text), switched on or off per page
-- from «السلاسل والتصنيفات ← صفحات الأقسام». Additive only: three columns with defaults, nothing that exists is changed. The strip
-- starts OFF everywhere, so no page of the website looks different until it is turned on for it. The picture of each sub-category is
-- its own existing `image_url` (the one the app's and the home's cards already use), so there is no new column for pictures.

ALTER TABLE public.catalog_nodes
  ADD COLUMN IF NOT EXISTS child_strip_show boolean  NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS child_strip_auto boolean  NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS child_strip_secs smallint NOT NULL DEFAULT 1;

ALTER TABLE public.catalog_nodes DROP CONSTRAINT IF EXISTS catalog_nodes_child_strip_secs_check;
ALTER TABLE public.catalog_nodes ADD CONSTRAINT catalog_nodes_child_strip_secs_check CHECK (child_strip_secs BETWEEN 1 AND 10);
