-- متابعة العيادات: جدول خاص لا يقرؤه ولا يعدّله إلا الحسابات المضافة في clinic_members
create table if not exists public.clinic_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
create table if not exists public.clinic_records (
  path text primary key check (path ~ '^(clinics|licenses|staff|ops|places|crew|settings)/[A-Za-z0-9_-]{1,80}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now()
);
alter table public.clinic_members enable row level security;
alter table public.clinic_records enable row level security;
revoke all on public.clinic_members, public.clinic_records from anon, authenticated;
grant select, insert, update, delete on public.clinic_records to authenticated;

create or replace function public.clinic_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clinic_members m where m.user_id = (select auth.uid()))
$$;
revoke all on function public.clinic_access() from public, anon;
grant execute on function public.clinic_access() to authenticated;

drop policy if exists "clinic members only" on public.clinic_records;
create policy "clinic members only" on public.clinic_records for all to authenticated
  using ((select public.clinic_access())) with check ((select public.clinic_access()));

do $$ begin
  alter publication supabase_realtime add table public.clinic_records;
exception when duplicate_object then null; end $$;
