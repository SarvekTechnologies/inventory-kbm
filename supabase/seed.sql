-- Local development only (runs on `supabase db reset`). Never pushed to production.
-- Master data only; logins are created with the create-user script.

insert into public.companies (name) values ('Atom'), ('Kajaria'), ('Somany') on conflict do nothing;
insert into public.sizes (label) values ('2x2'), ('2x4'), ('600x1200'), ('300x450') on conflict do nothing;
insert into public.categories (name) values ('Floor'), ('Wall'), ('Parking') on conflict do nothing;
insert into public.godowns (name, address) values ('Main Godown', null), ('Shop', null) on conflict do nothing;
