-- Clean up loading slips older than 5 days.
--
--  * every old slip loses its uploaded photo/PDF (the server deletes the file
--    through the Storage API, then calls finish_slip_cleanup);
--  * old draft, rejected and cancelled slips are deleted (they never touched
--    stock, and the function re-checks that no ledger row points at them);
--  * finalized and undone slips are KEPT with their lines: they are the stock
--    deduction history. Only the file goes; attachment_removed_at says when.
--  * slips still waiting for review (submitted) are not touched.
-- Stock, ledger and audit rows are never deleted.

alter table public.loading_slips
  add column attachment_removed_at timestamptz;

-- An uploaded slip may now be without its file once that was cleaned up.
alter table public.loading_slips drop constraint loading_slips_upload_has_file;
alter table public.loading_slips add constraint loading_slips_upload_has_file
  check (source = 'manual' or attachment_path is not null or attachment_removed_at is not null);

-- What a cleanup would do now. Read-only; admin only.
create function public.slip_cleanup_candidates(p_days int default 5)
returns table (slip_id uuid, slip_no text, status public.slip_status, attachment_path text, delete_slip boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep slips for at least one day.');
  end if;
  return query
    select s.id, s.slip_no, s.status, s.attachment_path,
           s.status in ('draft', 'rejected', 'cancelled')
             and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    from public.loading_slips s
    where s.created_at < now() - make_interval(days => p_days)
      and s.status <> 'submitted'
      and (s.attachment_path is not null or s.status in ('draft', 'rejected', 'cancelled'))
    order by s.created_at
    limit 500;
end
$$;

-- Starts today's cleanup: returns the candidates, or nothing if a cleanup
-- already ran in the last 20 hours. Admin only.
create function public.begin_slip_cleanup(p_days int default 5)
returns table (slip_id uuid, slip_no text, status public.slip_status, attachment_path text, delete_slip boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  perform public._require_admin();
  -- Row lock: two admins opening the app at once don't both run it.
  select (a.value ->> 'last_run')::timestamptz into v_last from public.app_settings a
  where a.key = 'slips.cleanup' for update;
  if v_last is not null and v_last > now() - interval '20 hours' then
    return;
  end if;
  insert into public.app_settings (key, value) values ('slips.cleanup', jsonb_build_object('last_run', now()))
  on conflict (key) do update set value = jsonb_build_object('last_run', now());
  return query select * from public.slip_cleanup_candidates(p_days);
end
$$;

-- Finishes a cleanup for slips whose files are already gone from Storage.
-- Re-checks every rule, so only eligible slips change. Admin only.
create function public.finish_slip_cleanup(p_slip_ids uuid[], p_days int default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted int;
  v_stripped int;
begin
  perform public._require_admin();
  if p_days is null or p_days < 1 then
    perform public._fail('bad-request', 'Keep slips for at least one day.');
  end if;

  with gone as (
    delete from public.loading_slips s
    where s.id = any (p_slip_ids)
      and s.created_at < now() - make_interval(days => p_days)
      and s.status in ('draft', 'rejected', 'cancelled')
      and not exists (select 1 from public.stock_movements m where m.slip_id = s.id)
    returning 1
  )
  select count(*) into v_deleted from gone;

  with kept as (
    update public.loading_slips s
    set attachment_path = null, attachment_type = null, attachment_removed_at = now()
    where s.id = any (p_slip_ids)
      and s.created_at < now() - make_interval(days => p_days)
      and s.status in ('finalized', 'reversed')
      and s.attachment_path is not null
    returning 1
  )
  select count(*) into v_stripped from kept;

  if v_deleted + v_stripped > 0 then
    perform public._audit('slips.cleanup', 'slip', null,
      jsonb_build_object('deleted_slips', v_deleted, 'files_removed_from_kept_slips', v_stripped, 'older_than_days', p_days));
  end if;
  return jsonb_build_object('deleted_slips', v_deleted, 'kept_slips_files_removed', v_stripped);
end
$$;

revoke execute on function
  public.slip_cleanup_candidates(int),
  public.begin_slip_cleanup(int),
  public.finish_slip_cleanup(uuid[], int)
from public, anon, authenticated;
grant execute on function
  public.slip_cleanup_candidates(int),
  public.begin_slip_cleanup(int),
  public.finish_slip_cleanup(uuid[], int)
to authenticated;
