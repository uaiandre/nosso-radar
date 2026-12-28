-- Bucket privado de avatares. Caminho: <group_id>/<user_id>/<nome>.(webp|png|jpg|jpeg)
-- Membros do grupo leem (URL assinada). Nenhuma policy de escrita para clientes:
-- upload/remoção só pela Edge Function com service_role, que também grava profiles.avatar_path.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_read_avatar(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(webp|png|jpg|jpeg)$'
    and exists (
      select 1 from public.group_members m
      where m.group_id = (select private.current_group_id())
        and m.group_id::text = split_part(p_name, '/', 1)
        and m.user_id::text = split_part(p_name, '/', 2)
    )
$$;

revoke all on function private.can_read_avatar(text) from public, anon;
grant execute on function private.can_read_avatar(text) to authenticated;

drop policy if exists avatars_member_read on storage.objects;
create policy avatars_member_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and private.can_read_avatar(name));

-- Chamado só pela Edge Function (service_role) após upload validado.
-- p_path null remove a referência; o caminho precisa pertencer ao próprio usuário (check em profiles).
create or replace function public.set_avatar_path(p_user_id uuid, p_path text)
returns public.profiles language plpgsql security invoker set search_path = '' as $$
declare
  r public.profiles;
begin
  update public.profiles set avatar_path = p_path where user_id = p_user_id returning * into r;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  return r;
end $$;

revoke all on function public.set_avatar_path(uuid, text) from public, anon, authenticated;
grant execute on function public.set_avatar_path(uuid, text) to service_role;
