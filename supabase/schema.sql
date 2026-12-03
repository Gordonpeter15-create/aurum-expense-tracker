-- =========================================================
-- Aurum: online database setup for Supabase
-- Run this once in your project: Supabase dashboard → SQL Editor → New query →
-- paste this whole file → Run. Running it again is safe.
-- =========================================================

-- ---------- Profiles: one per account ----------
create table if not exists public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text not null default '' check (char_length(display_name) <= 40),
  salutation        text not null default '' check (char_length(salutation) <= 10),
  avatar            text not null default 'monogram' check (char_length(avatar) <= 16),
  photo             text check (photo is null or char_length(photo) <= 200000), -- small square JPEG as a data URL
  theme             text not null default 'gold' check (char_length(theme) <= 16),
  mode              text not null default 'light' check (mode in ('light', 'dark')),
  currency          text not null default 'XAF' check (currency in ('XAF', 'USD', 'EUR', 'GBP')),
  budget            numeric(14, 2) not null default 0 check (budget >= 0),
  custom_categories text[] not null default '{}' check (cardinality(custom_categories) <= 12),
  motto             text not null default '' check (char_length(motto) <= 80),
  created_at        timestamptz not null default now()
);

-- ---------- Entries (income and expenses) ----------
create table if not exists public.transactions (
  id           text primary key check (char_length(id) between 6 and 40),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type         text not null check (type in ('income', 'expense')),
  description  text not null check (char_length(description) between 1 and 120),
  amount       numeric(14, 2) not null check (amount > 0),
  date         date not null,
  category     text not null check (char_length(category) <= 40),
  method       text not null default '' check (char_length(method) <= 30),
  note         text not null default '' check (char_length(note) <= 500),
  receipt_path text check (receipt_path is null or char_length(receipt_path) <= 200),
  created_at   timestamptz not null default now()
);
create index if not exists transactions_user_date_idx on public.transactions (user_id, date desc);

-- ---------- Table access for signed-in users (rows are still limited by the policies below) ----------
-- Newer Supabase projects no longer grant this automatically. Visitors who are not signed in get nothing.
revoke all on public.profiles, public.transactions from anon;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;

-- ---------- Row level security: everyone sees only their own rows ----------
alter table public.profiles enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "profiles: read own" on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
-- Profiles are created by the trigger below and removed with the account, so no insert/delete policy.

drop policy if exists "transactions: read own" on public.transactions;
drop policy if exists "transactions: add own" on public.transactions;
drop policy if exists "transactions: change own" on public.transactions;
drop policy if exists "transactions: delete own" on public.transactions;
create policy "transactions: read own" on public.transactions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "transactions: add own" on public.transactions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "transactions: change own" on public.transactions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "transactions: delete own" on public.transactions
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------- Create the profile when someone signs up ----------
-- The sign-up form sends name, title and the look chosen in the demo as user metadata.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, display_name, salutation, theme, mode, currency, budget)
  values (
    new.id,
    left(coalesce(m ->> 'display_name', ''), 40),
    left(coalesce(m ->> 'salutation', ''), 10),
    coalesce(nullif(left(m ->> 'theme', 16), ''), 'gold'),
    case when m ->> 'mode' = 'dark' then 'dark' else 'light' end,
    case when m ->> 'currency' in ('XAF', 'USD', 'EUR', 'GBP') then m ->> 'currency' else 'XAF' end,
    case when (m ->> 'budget') ~ '^[0-9]+(\.[0-9]+)?$' then (m ->> 'budget')::numeric else 0 end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Let people delete their own account ----------
-- Removes the sign-in, and with it (cascade) the profile and every entry.
-- Receipt images are removed by the app before this is called.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- Receipt images: private storage, one folder per account ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];

drop policy if exists "receipts: read own" on storage.objects;
drop policy if exists "receipts: add own" on storage.objects;
drop policy if exists "receipts: delete own" on storage.objects;
create policy "receipts: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
