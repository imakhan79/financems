-- Self-healing profiles: lets a signed-in user create their own missing profile,
-- and backfills any auth users that predate the on_auth_user_created trigger.

create or replace function public.ensure_my_profile() returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then return; end if;
  perform pg_advisory_xact_lock(hashtext('profiles.first_admin'));
  insert into public.profiles (id, email, full_name, role)
  select u.id, u.email,
         coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1)),
         case when exists (select 1 from public.profiles) then 'viewer' else 'admin' end::public.app_role
  from auth.users u where u.id = uid
  on conflict (id) do nothing;
end $$;

revoke execute on function public.ensure_my_profile() from public, anon;
grant execute on function public.ensure_my_profile() to authenticated;

-- One-time backfill (earliest user becomes admin if no profiles exist yet).
insert into public.profiles (id, email, full_name, role)
select u.id, u.email,
       coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1)),
       case when row_number() over (order by u.created_at) = 1
                 and not exists (select 1 from public.profiles) then 'admin' else 'viewer' end::public.app_role
from auth.users u
on conflict (id) do nothing;
