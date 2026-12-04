-- 1) The server's service-role key (used only for staff logins, profiles and
--    audit entries written by the server) needs table privileges. Supabase
--    normally grants these by default; migration 5 revoked defaults broadly.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- 2) Stock summary per company (reports, dashboard). Runs as the caller, so
--    Row Level Security applies: only active members get rows.
create function public.company_stock_summary()
returns table (
  company_id uuid,
  company_name text,
  products bigint,
  low_stock bigint,
  total_pieces numeric,
  total_sqft numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id,
    c.name,
    count(p.id),
    count(p.id) filter (where p.is_low_stock),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'piece'), 0),
    coalesce(sum(p.total_qty) filter (where p.stock_unit = 'sqft'), 0)
  from public.companies c
  left join public.products p on p.company_id = c.id and p.active
  where c.active
  group by c.id, c.name
  order by c.name_norm
$$;

revoke execute on function public.company_stock_summary() from public, anon;
grant execute on function public.company_stock_summary() to authenticated;
