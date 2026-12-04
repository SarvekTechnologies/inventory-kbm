-- Extensions, enum types and small shared helpers.

create extension if not exists pg_trgm with schema extensions;

create type public.app_role as enum ('admin', 'staff');
create type public.stock_unit as enum ('piece', 'sqft');
create type public.slip_status as enum ('draft', 'submitted', 'finalized', 'rejected', 'cancelled', 'reversed');
create type public.slip_source as enum ('manual', 'upload');
create type public.movement_kind as enum (
  'receipt', 'adjustment', 'transfer_out', 'transfer_in', 'slip_finalize', 'slip_reverse', 'import'
);

-- Lower-case, trimmed, single-spaced. Used for case-insensitive uniqueness and search.
create function public.normalize_text(t text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g'))
$$;

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Raises an error the API layer can map: `hint` carries a stable code,
-- `detail` optional JSON, `message` is shown to the user.
create function public._fail(p_code text, p_message text, p_detail jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'P0001',
    message = p_message,
    hint = p_code,
    detail = coalesce(p_detail::text, '');
end
$$;
