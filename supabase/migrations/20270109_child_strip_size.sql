-- The size of the cards of a page's sub-categories strip, set per page from «السلاسل والتصنيفات ← صفحات الأقسام» (a slider next to the
-- seconds one). Additive only: one column with a default, nothing that exists is changed. 100 = the size the strip has today, so no page
-- looks different until its size is moved. The value is a percent of that size (60 = smaller, 160 = bigger).

ALTER TABLE public.catalog_nodes
  ADD COLUMN IF NOT EXISTS child_strip_size smallint NOT NULL DEFAULT 100;

ALTER TABLE public.catalog_nodes DROP CONSTRAINT IF EXISTS catalog_nodes_child_strip_size_check;
ALTER TABLE public.catalog_nodes ADD CONSTRAINT catalog_nodes_child_strip_size_check CHECK (child_strip_size BETWEEN 60 AND 160);
