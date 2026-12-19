-- Finance Tracker database setup
-- Paste this whole file into Supabase -> SQL Editor -> New query, then click Run.
-- It is safe to run again: it only creates what is missing and resets the security policies.
--
-- Security model: every table has a user_id column and Row Level Security (RLS).
-- A signed-in person can only read and write rows where user_id is their own id.
-- Child rows (transactions etc.) also reference their parent with (id, user_id),
-- so nobody can attach a row to someone else's account or category.

-- ---------------------------------------------------------------- tables

create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  retirement_goal numeric(14, 2) not null default 5000000,
  created_at timestamptz not null default now()
);
-- Retirement estimate inputs (birth year, retire age, saving, raise %, growth %). Added later:
alter table public.settings add column if not exists plan jsonb not null default '{}'::jsonb;

create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  type text not null default 'checking' check (type in (
    'checking', 'savings', 'cash', 'investment', 'retirement', 'hsa', 'property',
    'other_asset', 'credit_card', 'loan', 'other_debt', 'mortgage')),
  archived boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kind text not null default 'expense' check (kind in ('income', 'expense', 'savings', 'ignore')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index if not exists categories_user_name on public.categories (user_id, lower(name));

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  file_name text not null default '',
  row_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  date date not null,
  description text not null default '',
  payee text not null default '',
  amount numeric(12, 2) not null, -- negative = money out, positive = money in
  category_id uuid,
  note text not null default '',
  check_number text not null default '',
  import_batch_id uuid,
  fingerprint text not null, -- used to skip rows that were already imported
  created_at timestamptz not null default now(),
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade,
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete set null (category_id),
  foreign key (import_batch_id, user_id) references public.import_batches (id, user_id) on delete cascade,
  unique (user_id, account_id, fingerprint)
);
create index if not exists transactions_user_date on public.transactions (user_id, date desc);
create index if not exists transactions_user_category on public.transactions (user_id, category_id);
create index if not exists transactions_batch on public.transactions (import_batch_id);

create table if not exists public.category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pattern text not null check (length(pattern) >= 3), -- upper-case text found in the bank description
  payee text not null default '',
  category_id uuid not null,
  created_at timestamptz not null default now(),
  unique (user_id, pattern),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete cascade
);

create table if not exists public.budget_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  group_name text not null default '',
  name text not null default '',
  amount numeric(12, 2) not null default 0, -- per month
  category_id uuid,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete set null (category_id)
);

create table if not exists public.net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  income_note text not null default '',
  notes text not null default '',
  goals text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, date),
  unique (id, user_id)
);

create table if not exists public.snapshot_balances (
  snapshot_id uuid not null,
  account_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  balance numeric(14, 2) not null default 0, -- debts are entered as positive amounts owed
  primary key (snapshot_id, account_id),
  foreign key (snapshot_id, user_id) references public.net_worth_snapshots (id, user_id) on delete cascade,
  foreign key (account_id, user_id) references public.accounts (id, user_id) on delete cascade
);

create table if not exists public.import_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  header_signature text not null, -- the file's column names, to recognise the same bank next time
  mapping jsonb not null,
  updated_at timestamptz not null default now(),
  unique (user_id, header_signature)
);

-- ---------------------------------------------------------------- security

do $$
declare
  t text;
begin
  foreach t in array array[
    'settings', 'accounts', 'categories', 'import_batches', 'transactions', 'category_rules',
    'budget_items', 'net_worth_snapshots', 'snapshot_balances', 'import_profiles'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Users manage their own rows" on public.%I', t);
    execute format(
      'create policy "Users manage their own rows" on public.%I for all to authenticated '
      'using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    -- Signed-out visitors get nothing; signed-in users get the normal operations (RLS still applies).
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
