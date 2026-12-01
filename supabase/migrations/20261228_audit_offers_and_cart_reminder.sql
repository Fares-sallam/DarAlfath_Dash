-- «سجل النشاط» for the discounts and offers, and for the cart-reminder switch. Both tables change what customers pay or receive, but
-- neither was in the log: who made an offer, who switched it on or off and when could not be told. The same row trigger the other
-- tables use (fn_audit_log_trigger: who, what, the row before and after) is attached to:
--   discount_offers         an offer made, changed, switched on or off, deleted
--   cart_reminder_settings  the reminder email switched on or off, its wait, its words
-- (the offers' target rows are not logged: every save replaces them, which would fill the log with noise; the offer's own row is
-- updated by each save, so the save itself is in the log.) Additive: two triggers; no row is touched and nothing is back-filled
-- (who made the offers that already exist is not known, and the log does not guess).

DROP TRIGGER IF EXISTS trg_audit_discount_offers ON public.discount_offers;
CREATE TRIGGER trg_audit_discount_offers
  AFTER INSERT OR UPDATE OR DELETE ON public.discount_offers
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DROP TRIGGER IF EXISTS trg_audit_cart_reminder_settings ON public.cart_reminder_settings;
CREATE TRIGGER trg_audit_cart_reminder_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.cart_reminder_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();
