-- The few pgTAP functions our tests use, so the same test files run in PGlite.
-- Each assertion returns one line: "ok - …" or "not ok - … # got …, expected …".

create function extensions.no_plan() returns setof text language sql as $$ select null::text where false $$;
create function extensions.finish() returns setof text language sql as $$ select null::text where false $$;

create function extensions.ok(p_ok boolean, p_desc text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'ok - ' else 'not ok - ' end || p_desc
$$;

create function extensions.is(p_got anyelement, p_want anyelement, p_desc text) returns text language sql as $$
  select case when p_got is not distinct from p_want then 'ok - ' || p_desc
         else 'not ok - ' || p_desc || ' # got ' || coalesce(p_got::text, 'NULL') || ', expected ' || coalesce(p_want::text, 'NULL') end
$$;

create function extensions.matches(p_got text, p_re text, p_desc text) returns text language sql as $$
  select case when p_got ~ p_re then 'ok - ' || p_desc
         else 'not ok - ' || p_desc || ' # got ' || coalesce(p_got, 'NULL') || ', expected to match ' || p_re end
$$;

grant execute on function extensions.no_plan(), extensions.finish(), extensions.ok(boolean, text),
  extensions.is(anyelement, anyelement, text), extensions.matches(text, text, text) to anon, authenticated;
