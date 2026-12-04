-- Functions that raise errors via _fail() must not be labelled STABLE/IMMUTABLE
-- (flagged by `supabase db lint`): the planner may cache or pre-evaluate those.
alter function public._require_admin() volatile;
alter function public._require_member() volatile;
alter function public._require_active_godown(uuid) volatile;
alter function public._check_qty(numeric, public.stock_unit, boolean) volatile;
alter function public.to_stock_unit(uuid, numeric, public.stock_unit) volatile;
alter function public._check_attachment(text, text) volatile;
