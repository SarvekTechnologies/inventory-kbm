-- Storage buckets and policies.
--  product-images: public read (browser/CDN caching), admins upload/replace/delete.
--  slip-uploads:   private. Staff upload into and read their own folder ({user_id}/...);
--                  admins read everything. Only admins delete.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('product-images', 'product-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']),
  ('slip-uploads', 'slip-uploads', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy product_images_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and (select public.is_admin()));
create policy product_images_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select public.is_admin()))
  with check (bucket_id = 'product-images' and (select public.is_admin()));
create policy product_images_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and (select public.is_admin()));
create policy product_images_member_select on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and (select public.is_active_member()));

create policy slip_uploads_own_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'slip-uploads'
    and (select public.is_active_member())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy slip_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'slip-uploads'
    and (
      (select public.is_admin())
      or ((select public.is_active_member()) and (storage.foldername(name))[1] = (select auth.uid())::text)
    )
  );
create policy slip_uploads_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'slip-uploads' and (select public.is_admin()));
