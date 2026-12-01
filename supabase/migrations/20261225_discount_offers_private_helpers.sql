-- The three helpers behind apply_offers and the two public views are for those callers only (they run as the owner), not for a
-- visitor or a signed-in customer to call from the browser. Applied to the live database right after 20261224_discount_offers
-- (the first file now already grants them this way; this one fixes a database that got the first version).
REVOKE ALL ON FUNCTION public.offer_unit_price(uuid, boolean, numeric, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.offer_blocks_coupon(uuid, boolean, numeric, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.offer_blocking_names(uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.offer_unit_price(uuid, boolean, numeric, numeric, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.offer_blocks_coupon(uuid, boolean, numeric, numeric, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.offer_blocking_names(uuid, boolean, text, uuid) TO service_role;
