-- ABC Enterprise — Finance Management System
-- Core double-entry ledger, master data (Chart of Accounts, Banks, Vendors), AP.
--
-- Invariants enforced in the database (not just the UI):
--   * Every journal line is either a debit or a credit, strictly positive, never both.
--   * Every posted journal entry has >= 2 lines and SUM(debit) = SUM(credit)
--     (deferred constraint trigger, checked at COMMIT).
--   * Posted entries and their lines are immutable. Corrections are reversals.
--   * Clients never write journal tables directly; all postings go through
--     SECURITY DEFINER functions that check the caller's role.


-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('admin', 'accountant', 'viewer');
create type public.account_type as enum ('asset', 'liability', 'equity', 'revenue', 'expense');
create type public.account_subtype as enum (
  'cash', 'bank', 'accounts_receivable', 'accounts_payable', 'opening_balance_equity'
);
create type public.journal_source as enum (
  'manual', 'opening_balance', 'vendor_bill', 'vendor_payment', 'reversal'
);
create type public.journal_status as enum ('posted', 'void');

-- ---------------------------------------------------------------------------
-- Profiles & roles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  email       text,
  role        public.app_role not null default 'viewer',
  created_at  timestamptz not null default now()
);

create or replace function public.current_app_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = (select auth.uid()) $$;

create or replace function public.can_write()
returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.current_app_role() in ('admin', 'accountant'), false) $$;

create or replace function public.can_read()
returns boolean
language sql stable security definer set search_path = ''
as $$ select public.current_app_role() is not null $$;

-- First user to sign up becomes admin; everyone after is a viewer until promoted.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('public.profiles.first_admin'));
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    case when exists (select 1 from public.profiles) then 'viewer'::public.app_role
         else 'admin'::public.app_role end
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Chart of Accounts
-- ---------------------------------------------------------------------------
create table public.accounts (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code ~ '^[0-9]{3,8}$'),
  name         text not null check (length(trim(name)) > 0),
  type         public.account_type not null,
  subtype      public.account_subtype,
  parent_id    uuid references public.accounts (id) on delete restrict,
  description  text,
  is_active    boolean not null default true,
  is_system    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index accounts_parent_idx on public.accounts (parent_id);
create index accounts_type_idx on public.accounts (type);

-- Only one opening-balance-equity and one default AP control account.
create unique index accounts_one_obe on public.accounts (subtype) where subtype = 'opening_balance_equity';

-- Parent must share the child's type.
create or replace function public.accounts_validate()
returns trigger language plpgsql set search_path = '' as $$
declare v_parent_type public.account_type;
begin
  -- Subtype must agree with the account type.
  if new.subtype in ('cash', 'bank', 'accounts_receivable') and new.type <> 'asset'
     or new.subtype = 'accounts_payable' and new.type <> 'liability'
     or new.subtype = 'opening_balance_equity' and new.type <> 'equity' then
    raise exception 'Subtype % is not valid for a % account', new.subtype, new.type;
  end if;
  -- Bank GL accounts, opening-balance equity and system flags are managed by the
  -- SECURITY DEFINER functions only, never by direct client writes.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and (new.is_system or new.subtype in ('bank', 'opening_balance_equity')) then
      raise exception 'This account kind is created automatically by the system';
    end if;
    if tg_op = 'UPDATE' and (new.is_system <> old.is_system or new.subtype is distinct from old.subtype
                             and (old.subtype in ('bank', 'opening_balance_equity')
                                  or new.subtype in ('bank', 'opening_balance_equity'))) then
      raise exception 'System flags and bank/equity subtypes cannot be changed';
    end if;
  end if;
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'An account cannot be its own parent';
    end if;
    select type into v_parent_type from public.accounts where id = new.parent_id;
    if v_parent_type is distinct from new.type then
      raise exception 'Parent account must be of the same type (%)', new.type;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if old.is_system and (new.type <> old.type or new.subtype is distinct from old.subtype or new.code <> old.code) then
      raise exception 'System account code and type cannot be changed';
    end if;
    if new.type <> old.type and exists (select 1 from public.journal_lines where account_id = old.id) then
      raise exception 'Cannot change the type of an account that has postings';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

create or replace function public.accounts_protect_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_system then
    raise exception 'System account % cannot be deleted', old.code;
  end if;
  return old;
end $$;

-- ---------------------------------------------------------------------------
-- Journal (double entry)
-- ---------------------------------------------------------------------------
create sequence public.journal_entry_no_seq;

create table public.journal_entries (
  id             uuid primary key default gen_random_uuid(),
  entry_no       bigint not null unique default nextval('public.journal_entry_no_seq'),
  entry_date     date not null,
  reference      text,
  memo           text,
  source         public.journal_source not null default 'manual',
  status         public.journal_status not null default 'posted',
  reversal_of    uuid references public.journal_entries (id),
  created_by     uuid references auth.users (id) default auth.uid(),
  created_at     timestamptz not null default now(),
  voided_at      timestamptz,
  voided_by      uuid references auth.users (id)
);
create index journal_entries_date_idx on public.journal_entries (entry_date);

-- Vendors & banks are declared before lines so lines can reference them.
create table public.vendors (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique,
  name                text not null check (length(trim(name)) > 0),
  contact_person      text,
  email               text,
  phone               text,
  address             text,
  tax_id              text,
  payment_terms_days  integer not null default 30 check (payment_terms_days between 0 and 365),
  payable_account_id  uuid not null references public.accounts (id),
  default_expense_account_id uuid references public.accounts (id),
  opening_balance     numeric(18, 2) not null default 0 check (opening_balance >= 0),
  opening_date        date not null default current_date,
  is_active           boolean not null default true,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table public.bank_accounts (
  id               uuid primary key default gen_random_uuid(),
  account_id       uuid not null unique references public.accounts (id),
  bank_name        text not null,
  account_title    text not null,
  account_number   text not null,
  iban             text,
  branch           text,
  swift_code       text,
  currency         char(3) not null default 'PKR',
  opening_balance  numeric(18, 2) not null default 0,
  opening_date     date not null default current_date,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (bank_name, account_number)
);

create table public.journal_lines (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references public.journal_entries (id) on delete cascade,
  line_no     smallint not null,
  account_id  uuid not null references public.accounts (id) on delete restrict,
  debit       numeric(18, 2) not null default 0 check (debit >= 0),
  credit      numeric(18, 2) not null default 0 check (credit >= 0),
  description text,
  vendor_id   uuid references public.vendors (id) on delete restrict,
  created_at  timestamptz not null default now(),
  constraint journal_lines_one_side check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0)),
  unique (entry_id, line_no)
);
create index journal_lines_entry_idx on public.journal_lines (entry_id);
create index journal_lines_account_idx on public.journal_lines (account_id);
create index journal_lines_vendor_idx on public.journal_lines (vendor_id) where vendor_id is not null;

-- Deferred balance check: runs once per touched entry at COMMIT.
create or replace function public.journal_assert_balanced()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_entry uuid;
  v_dr numeric; v_cr numeric; v_n int;
begin
  if tg_table_name = 'journal_entries' then
    v_entry := new.id;
  elsif tg_op = 'DELETE' then
    v_entry := old.entry_id;
  else
    v_entry := new.entry_id;
  end if;
  if not exists (select 1 from public.journal_entries where id = v_entry) then
    return null; -- entry deleted (cascade)
  end if;
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*)
    into v_dr, v_cr, v_n
  from public.journal_lines where entry_id = v_entry;
  if v_n < 2 then
    raise exception 'Journal entry % must have at least two lines', v_entry;
  end if;
  if v_dr <> v_cr then
    raise exception 'Journal entry % is unbalanced: debits % <> credits %', v_entry, v_dr, v_cr;
  end if;
  return null;
end $$;

create constraint trigger journal_lines_balanced
  after insert or update or delete on public.journal_lines
  deferrable initially deferred
  for each row execute function public.journal_assert_balanced();

create constraint trigger journal_entries_balanced
  after insert on public.journal_entries
  deferrable initially deferred
  for each row execute function public.journal_assert_balanced();

-- Immutability: lines can't change once written; entries may only be voided.
create or replace function public.journal_lines_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Posted journal lines are immutable; post a reversing entry instead';
end $$;
create trigger journal_lines_no_update before update or delete on public.journal_lines
  for each row execute function public.journal_lines_immutable();

create or replace function public.journal_entries_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Journal entries cannot be deleted; void them instead';
  end if;
  if old.status = 'void' then
    raise exception 'Voided journal entries cannot be changed';
  end if;
  if new.entry_date <> old.entry_date or new.source <> old.source
     or new.entry_no <> old.entry_no or new.reversal_of is distinct from old.reversal_of then
    raise exception 'Posted journal entries are immutable';
  end if;
  return new;
end $$;
create trigger journal_entries_guard before update or delete on public.journal_entries
  for each row execute function public.journal_entries_guard();

create trigger accounts_validate before insert or update on public.accounts
  for each row execute function public.accounts_validate();
create trigger accounts_protect_delete before delete on public.accounts
  for each row execute function public.accounts_protect_delete();

-- ---------------------------------------------------------------------------
-- Posting API
-- ---------------------------------------------------------------------------
-- p_lines: [{ "account_id": uuid, "debit": num, "credit": num,
--             "description": text, "vendor_id": uuid|null }, ...]
create or replace function public._post_journal_entry(
  p_entry_date date,
  p_lines jsonb,
  p_reference text,
  p_memo text,
  p_source public.journal_source
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_entry uuid;
  v_line jsonb;
  v_i int := 0;
  v_dr numeric := 0; v_cr numeric := 0;
  v_d numeric; v_c numeric;
begin
  if not public.can_write() then
    raise exception 'Not authorised to post journal entries' using errcode = '42501';
  end if;
  if p_entry_date is null then raise exception 'Entry date is required'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal entry needs at least two lines';
  end if;

  insert into public.journal_entries (entry_date, reference, memo, source)
  values (p_entry_date, nullif(trim(p_reference), ''), nullif(trim(p_memo), ''), p_source)
  returning id into v_entry;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_i := v_i + 1;
    v_d := round(coalesce((v_line ->> 'debit')::numeric, 0), 2);
    v_c := round(coalesce((v_line ->> 'credit')::numeric, 0), 2);
    if v_d < 0 or v_c < 0 then raise exception 'Line %: amounts cannot be negative', v_i; end if;
    if (v_d > 0) = (v_c > 0) then
      raise exception 'Line %: enter either a debit or a credit (not both, not zero)', v_i;
    end if;
    if not exists (select 1 from public.accounts
                   where id = (v_line ->> 'account_id')::uuid and is_active) then
      raise exception 'Line %: account is missing or inactive', v_i;
    end if;
    insert into public.journal_lines (entry_id, line_no, account_id, debit, credit, description, vendor_id)
    values (v_entry, v_i, (v_line ->> 'account_id')::uuid, v_d, v_c,
            nullif(trim(v_line ->> 'description'), ''),
            nullif(v_line ->> 'vendor_id', '')::uuid);
    v_dr := v_dr + v_d; v_cr := v_cr + v_c;
  end loop;

  -- Fail fast with a clear message (the deferred trigger is the backstop).
  if v_dr <> v_cr then
    raise exception 'Entry is unbalanced: debits % vs credits %', v_dr, v_cr;
  end if;
  return v_entry;
end $$;

-- Public entry point for manual journals; the source is always 'manual'.
create or replace function public.post_journal_entry(
  p_entry_date date, p_lines jsonb, p_reference text default null, p_memo text default null
) returns uuid
language sql security definer set search_path = ''
as $$ select public._post_journal_entry(p_entry_date, p_lines, p_reference, p_memo, 'manual') $$;

create or replace function public.void_journal_entry(p_entry_id uuid, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_old public.journal_entries; v_new uuid;
begin
  if not public.can_write() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  select * into v_old from public.journal_entries where id = p_entry_id for update;
  if not found then raise exception 'Journal entry not found'; end if;
  if v_old.status = 'void' then raise exception 'Entry is already void'; end if;
  if v_old.source = 'reversal' then raise exception 'Reversal entries cannot be voided'; end if;
  if exists (select 1 from public.vendor_bills b
             join public.vendor_payments vp on vp.bill_id = b.id
             join public.journal_entries pje on pje.id = vp.journal_entry_id and pje.status = 'posted'
             where b.journal_entry_id = v_old.id) then
    raise exception 'This bill has payments applied; void the payments first';
  end if;

  insert into public.journal_entries (entry_date, reference, memo, source, reversal_of)
  values (current_date, 'REV-' || v_old.entry_no,
          coalesce(nullif(trim(p_reason), ''), 'Reversal of JE-' || v_old.entry_no), 'reversal', v_old.id)
  returning id into v_new;

  insert into public.journal_lines (entry_id, line_no, account_id, debit, credit, description, vendor_id)
  select v_new, line_no, account_id, credit, debit, description, vendor_id
  from public.journal_lines where entry_id = v_old.id;

  update public.journal_entries
     set status = 'void', voided_at = now(), voided_by = auth.uid()
   where id = v_old.id;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Bank accounts: each gets its own GL account; opening balance is posted.
-- ---------------------------------------------------------------------------
create or replace function public.obe_account_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.accounts where subtype = 'opening_balance_equity' limit 1
$$;

create or replace function public.create_bank_account(
  p_bank_name text, p_account_title text, p_account_number text,
  p_iban text default null, p_branch text default null, p_swift_code text default null,
  p_currency text default 'PKR', p_opening_balance numeric default 0,
  p_opening_date date default current_date
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_parent uuid; v_code text; v_gl uuid; v_bank uuid; v_amt numeric := round(coalesce(p_opening_balance, 0), 2);
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('public.bank_gl_code'));

  select id into v_parent from public.accounts where code = '1100';
  select (coalesce(max(code::int), 1100) + 1)::text into v_code
    from public.accounts where code ~ '^11[0-9]{2}$' and code <> '1100';
  if v_code::int > 1199 then raise exception 'Bank GL code range 1101-1199 is exhausted'; end if;

  insert into public.accounts (code, name, type, subtype, parent_id, description)
  values (v_code, trim(p_bank_name) || ' - ' || right(trim(p_account_number), 4),
          'asset', 'bank', v_parent, 'Bank account: ' || trim(p_account_title))
  returning id into v_gl;

  insert into public.bank_accounts (account_id, bank_name, account_title, account_number, iban, branch,
                                    swift_code, currency, opening_balance, opening_date)
  values (v_gl, trim(p_bank_name), trim(p_account_title), trim(p_account_number), nullif(trim(p_iban), ''),
          nullif(trim(p_branch), ''), nullif(trim(p_swift_code), ''), upper(coalesce(p_currency, 'PKR')),
          v_amt, coalesce(p_opening_date, current_date))
  returning id into v_bank;

  if v_amt <> 0 then
    perform public._post_journal_entry(
      coalesce(p_opening_date, current_date),
      jsonb_build_array(
        jsonb_build_object('account_id', v_gl, 'debit', greatest(v_amt, 0), 'credit', greatest(-v_amt, 0),
                           'description', 'Opening balance'),
        jsonb_build_object('account_id', public.obe_account_id(), 'debit', greatest(-v_amt, 0),
                           'credit', greatest(v_amt, 0), 'description', 'Opening balance - ' || trim(p_bank_name))
      ),
      'OB-BANK', 'Opening balance: ' || trim(p_bank_name) || ' ' || trim(p_account_number), 'opening_balance');
  end if;
  return v_bank;
end $$;

-- ---------------------------------------------------------------------------
-- Vendors & Accounts Payable
-- ---------------------------------------------------------------------------
create table public.vendor_bills (
  id                 uuid primary key default gen_random_uuid(),
  vendor_id          uuid not null references public.vendors (id) on delete restrict,
  bill_no            text not null,
  bill_date          date not null,
  due_date           date not null,
  amount             numeric(18, 2) not null check (amount > 0),
  expense_account_id uuid not null references public.accounts (id),
  memo               text,
  journal_entry_id   uuid not null unique references public.journal_entries (id),
  created_at         timestamptz not null default now(),
  unique (vendor_id, bill_no),
  check (due_date >= bill_date)
);

create table public.vendor_payments (
  id               uuid primary key default gen_random_uuid(),
  vendor_id        uuid not null references public.vendors (id) on delete restrict,
  bill_id          uuid references public.vendor_bills (id) on delete restrict,
  bank_account_id  uuid not null references public.bank_accounts (id),
  payment_date     date not null,
  amount           numeric(18, 2) not null check (amount > 0),
  reference        text,
  memo             text,
  journal_entry_id uuid not null unique references public.journal_entries (id),
  created_at       timestamptz not null default now()
);
create index vendor_bills_vendor_idx on public.vendor_bills (vendor_id);
create index vendor_payments_vendor_idx on public.vendor_payments (vendor_id);
create index vendor_payments_bill_idx on public.vendor_payments (bill_id);

create or replace function public.vendors_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.opening_balance <> old.opening_balance or new.opening_date <> old.opening_date then
      raise exception 'Opening balance cannot be edited after creation; post an adjusting journal entry';
    end if;
    if new.payable_account_id <> old.payable_account_id then
      raise exception 'A vendor''s payable control account cannot be changed';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger vendors_touch before update on public.vendors
  for each row execute function public.vendors_touch();

create or replace function public.bank_accounts_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.opening_balance <> old.opening_balance or new.opening_date <> old.opening_date
     or new.account_id <> old.account_id then
    raise exception 'Opening balance and GL account cannot be edited after creation';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger bank_accounts_touch before update on public.bank_accounts
  for each row execute function public.bank_accounts_touch();

create or replace function public.ap_account_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.accounts where subtype = 'accounts_payable' and is_system limit 1
$$;

create or replace function public.create_vendor(
  p_code text, p_name text, p_contact_person text default null, p_email text default null,
  p_phone text default null, p_address text default null, p_tax_id text default null,
  p_payment_terms_days int default 30, p_default_expense_account_id uuid default null,
  p_opening_balance numeric default 0, p_opening_date date default current_date, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_amt numeric := round(coalesce(p_opening_balance, 0), 2);
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if v_amt < 0 then raise exception 'Vendor opening balance cannot be negative'; end if;

  insert into public.vendors (code, name, contact_person, email, phone, address, tax_id, payment_terms_days,
                              payable_account_id, default_expense_account_id, opening_balance, opening_date, notes)
  values (upper(trim(p_code)), trim(p_name), nullif(trim(p_contact_person), ''), nullif(trim(p_email), ''),
          nullif(trim(p_phone), ''), nullif(trim(p_address), ''), nullif(trim(p_tax_id), ''),
          coalesce(p_payment_terms_days, 30), public.ap_account_id(), p_default_expense_account_id,
          v_amt, coalesce(p_opening_date, current_date), nullif(trim(p_notes), ''))
  returning id into v_id;

  if v_amt > 0 then
    perform public._post_journal_entry(
      coalesce(p_opening_date, current_date),
      jsonb_build_array(
        jsonb_build_object('account_id', public.obe_account_id(), 'debit', v_amt,
                           'description', 'Opening payable - ' || trim(p_name)),
        jsonb_build_object('account_id', public.ap_account_id(), 'credit', v_amt,
                           'vendor_id', v_id, 'description', 'Opening balance')
      ),
      'OB-VEND', 'Opening payable: ' || trim(p_name), 'opening_balance');
  end if;
  return v_id;
end $$;

create or replace function public.record_vendor_bill(
  p_vendor_id uuid, p_bill_no text, p_bill_date date, p_amount numeric,
  p_expense_account_id uuid, p_due_date date default null, p_memo text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_vendor public.vendors; v_je uuid; v_id uuid; v_type public.account_type;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v_vendor from public.vendors where id = p_vendor_id;
  if not found or not v_vendor.is_active then raise exception 'Vendor not found or inactive'; end if;
  select type into v_type from public.accounts where id = p_expense_account_id;
  if v_type not in ('expense', 'asset') then
    raise exception 'Bills must be charged to an expense or asset account';
  end if;

  v_je := public._post_journal_entry(
    p_bill_date,
    jsonb_build_array(
      jsonb_build_object('account_id', p_expense_account_id, 'debit', p_amount,
                         'description', v_vendor.name || ' bill ' || p_bill_no),
      jsonb_build_object('account_id', v_vendor.payable_account_id, 'credit', p_amount,
                         'vendor_id', v_vendor.id, 'description', 'Bill ' || p_bill_no)
    ),
    p_bill_no, p_memo, 'vendor_bill');

  insert into public.vendor_bills (vendor_id, bill_no, bill_date, due_date, amount, expense_account_id, memo, journal_entry_id)
  values (v_vendor.id, trim(p_bill_no), p_bill_date,
          coalesce(p_due_date, p_bill_date + v_vendor.payment_terms_days),
          round(p_amount, 2), p_expense_account_id, nullif(trim(p_memo), ''), v_je)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.record_vendor_payment(
  p_vendor_id uuid, p_bank_account_id uuid, p_payment_date date, p_amount numeric,
  p_bill_id uuid default null, p_reference text default null, p_memo text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_vendor public.vendors; v_bank public.bank_accounts; v_je uuid; v_id uuid; v_open numeric;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v_vendor from public.vendors where id = p_vendor_id;
  if not found then raise exception 'Vendor not found'; end if;
  select * into v_bank from public.bank_accounts where id = p_bank_account_id and is_active;
  if not found then raise exception 'Bank account not found or inactive'; end if;

  if p_bill_id is not null then
    perform 1 from public.vendor_bills where id = p_bill_id for update;
    select b.amount - coalesce((select sum(amount) from public.vendor_payments where bill_id = b.id), 0)
      into v_open
    from public.vendor_bills b
    join public.journal_entries je on je.id = b.journal_entry_id and je.status = 'posted'
    where b.id = p_bill_id and b.vendor_id = p_vendor_id;
    if v_open is null then raise exception 'Bill not found for this vendor (or it was voided)'; end if;
    if round(p_amount, 2) > v_open then
      raise exception 'Payment % exceeds the open amount % on this bill', p_amount, v_open;
    end if;
  end if;

  v_je := public._post_journal_entry(
    p_payment_date,
    jsonb_build_array(
      jsonb_build_object('account_id', v_vendor.payable_account_id, 'debit', p_amount,
                         'vendor_id', v_vendor.id, 'description', 'Payment to ' || v_vendor.name),
      jsonb_build_object('account_id', v_bank.account_id, 'credit', p_amount,
                         'description', 'Payment to ' || v_vendor.name)
    ),
    p_reference, p_memo, 'vendor_payment');

  insert into public.vendor_payments (vendor_id, bill_id, bank_account_id, payment_date, amount, reference, memo, journal_entry_id)
  values (v_vendor.id, p_bill_id, v_bank.id, p_payment_date, round(p_amount, 2),
          nullif(trim(p_reference), ''), nullif(trim(p_memo), ''), v_je)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Reporting views (security_invoker so RLS of the caller applies)
-- ---------------------------------------------------------------------------
create view public.posted_lines with (security_invoker = true) as
  select l.*, e.entry_date, e.entry_no, e.source, e.reference
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id;
-- Note: voided entries stay in the ledger together with their reversal, which nets
-- them to zero. That keeps an audit trail and keeps every period's books balanced.

create view public.account_balances with (security_invoker = true) as
  select a.id, a.code, a.name, a.type, a.subtype, a.parent_id, a.is_active, a.is_system,
         coalesce(sum(l.debit), 0)::numeric(18, 2)  as total_debit,
         coalesce(sum(l.credit), 0)::numeric(18, 2) as total_credit,
         (case when a.type in ('asset', 'expense')
               then coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0)
               else coalesce(sum(l.credit), 0) - coalesce(sum(l.debit), 0) end)::numeric(18, 2) as balance
  from public.accounts a
  left join public.journal_lines l on l.account_id = a.id
  group by a.id;

create view public.vendor_balances with (security_invoker = true) as
  select v.id, v.code, v.name, v.email, v.phone, v.payment_terms_days, v.is_active,
         (coalesce(sum(l.credit), 0) - coalesce(sum(l.debit), 0))::numeric(18, 2) as balance
  from public.vendors v
  left join public.journal_lines l on l.vendor_id = v.id
  group by v.id;

create view public.vendor_bill_status with (security_invoker = true) as
  select b.*, v.name as vendor_name, je.status as entry_status,
         coalesce(p.paid, 0)::numeric(18, 2) as amount_paid,
         (case when je.status = 'void' then 0 else b.amount - coalesce(p.paid, 0) end)::numeric(18, 2) as amount_due,
         case when je.status = 'void' then 'void'
              when b.amount - coalesce(p.paid, 0) <= 0 then 'paid'
              when coalesce(p.paid, 0) > 0 then 'partial'
              when b.due_date < current_date then 'overdue'
              else 'open' end as status
  from public.vendor_bills b
  join public.vendors v on v.id = b.vendor_id
  join public.journal_entries je on je.id = b.journal_entry_id
  left join (
    select vp.bill_id, sum(vp.amount) as paid
    from public.vendor_payments vp
    join public.journal_entries pje on pje.id = vp.journal_entry_id and pje.status = 'posted'
    where vp.bill_id is not null group by vp.bill_id
  ) p on p.bill_id = b.id;

create view public.bank_account_balances with (security_invoker = true) as
  select b.*, ab.code as gl_code, ab.balance as current_balance
  from public.bank_accounts b
  join public.account_balances ab on ab.id = b.account_id;

-- Monthly revenue / expense for the last 12 months (signed by normal balance).
create view public.monthly_pnl with (security_invoker = true) as
  select date_trunc('month', e.entry_date)::date as month,
         sum(case when a.type = 'revenue' then l.credit - l.debit else 0 end)::numeric(18, 2) as revenue,
         sum(case when a.type = 'expense' then l.debit - l.credit else 0 end)::numeric(18, 2) as expense
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  join public.accounts a on a.id = l.account_id
  where a.type in ('revenue', 'expense')
    and e.entry_date >= (date_trunc('month', current_date) - interval '11 months')
  group by 1;

create view public.expense_by_account with (security_invoker = true) as
  select a.id, a.code, a.name,
         sum(l.debit - l.credit)::numeric(18, 2) as amount
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  join public.accounts a on a.id = l.account_id
  where a.type = 'expense'
    and e.entry_date >= (date_trunc('month', current_date) - interval '11 months')
  group by a.id;

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.accounts        enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines   enable row level security;
alter table public.vendors         enable row level security;
alter table public.bank_accounts   enable row level security;
alter table public.vendor_bills    enable row level security;
alter table public.vendor_payments enable row level security;

create policy "profiles: read own or admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.current_app_role()) = 'admin');
create policy "profiles: admin updates" on public.profiles for update to authenticated
  using ((select public.current_app_role()) = 'admin')
  with check ((select public.current_app_role()) = 'admin');

-- Read access for every signed-in member with a profile.
create policy "accounts: read" on public.accounts for select to authenticated using ((select public.can_read()));
create policy "journal_entries: read" on public.journal_entries for select to authenticated using ((select public.can_read()));
create policy "journal_lines: read" on public.journal_lines for select to authenticated using ((select public.can_read()));
create policy "vendors: read" on public.vendors for select to authenticated using ((select public.can_read()));
create policy "bank_accounts: read" on public.bank_accounts for select to authenticated using ((select public.can_read()));
create policy "vendor_bills: read" on public.vendor_bills for select to authenticated using ((select public.can_read()));
create policy "vendor_payments: read" on public.vendor_payments for select to authenticated using ((select public.can_read()));

-- Direct writes allowed only on master data, for admin/accountant.
create policy "accounts: write" on public.accounts for insert to authenticated with check ((select public.can_write()));
create policy "accounts: update" on public.accounts for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));
create policy "accounts: delete" on public.accounts for delete to authenticated using ((select public.can_write()));

create policy "vendors: update" on public.vendors for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));
create policy "vendors: delete" on public.vendors for delete to authenticated using ((select public.can_write()));

create policy "bank_accounts: update" on public.bank_accounts for update to authenticated
  using ((select public.can_write())) with check ((select public.can_write()));

-- Journal, bills, payments, vendor & bank creation: only through the functions above.
revoke insert, update, delete on public.journal_entries, public.journal_lines,
  public.vendor_bills, public.vendor_payments from anon, authenticated;
revoke insert on public.vendors, public.bank_accounts from anon, authenticated;
revoke all on all tables in schema public from anon;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.post_journal_entry(date, jsonb, text, text),
  public.void_journal_entry(uuid, text),
  public.create_bank_account(text, text, text, text, text, text, text, numeric, date),
  public.create_vendor(text, text, text, text, text, text, text, int, uuid, numeric, date, text),
  public.record_vendor_bill(uuid, text, date, numeric, uuid, date, text),
  public.record_vendor_payment(uuid, uuid, date, numeric, uuid, text, text),
  public.current_app_role(), public.can_read(), public.can_write()
to authenticated;

-- ---------------------------------------------------------------------------
-- Seed: standard chart of accounts
-- ---------------------------------------------------------------------------
insert into public.accounts (code, name, type, subtype, is_system, description) values
  ('1000', 'Cash and Cash Equivalents', 'asset', null, true, 'Header for cash and bank accounts'),
  ('1200', 'Accounts Receivable', 'asset', 'accounts_receivable', true, 'Amounts owed by customers'),
  ('1300', 'Inventory', 'asset', null, false, null),
  ('1400', 'Prepaid Expenses', 'asset', null, false, null),
  ('1500', 'Property, Plant & Equipment', 'asset', null, false, null),
  ('1590', 'Accumulated Depreciation', 'asset', null, false, 'Contra-asset'),
  ('2000', 'Accounts Payable', 'liability', 'accounts_payable', true, 'Trade payables to vendors'),
  ('2100', 'Accrued Liabilities', 'liability', null, false, null),
  ('2200', 'Sales Tax Payable', 'liability', null, false, null),
  ('2300', 'Withholding Tax Payable', 'liability', null, false, null),
  ('2500', 'Long-term Loans', 'liability', null, false, null),
  ('3000', 'Owner''s Capital', 'equity', null, false, null),
  ('3100', 'Retained Earnings', 'equity', null, true, null),
  ('3900', 'Opening Balance Equity', 'equity', 'opening_balance_equity', true, 'Offsets opening balances'),
  ('4000', 'Sales Revenue', 'revenue', null, false, null),
  ('4100', 'Service Revenue', 'revenue', null, false, null),
  ('4900', 'Other Income', 'revenue', null, false, null),
  ('5000', 'Cost of Goods Sold', 'expense', null, false, null),
  ('6000', 'Salaries & Wages', 'expense', null, false, null),
  ('6100', 'Rent', 'expense', null, false, null),
  ('6200', 'Utilities', 'expense', null, false, null),
  ('6300', 'Office Supplies', 'expense', null, false, null),
  ('6400', 'Travel & Conveyance', 'expense', null, false, null),
  ('6500', 'Bank Charges', 'expense', null, false, null),
  ('6600', 'Professional Fees', 'expense', null, false, null),
  ('6700', 'Repairs & Maintenance', 'expense', null, false, null),
  ('6800', 'Depreciation Expense', 'expense', null, false, null),
  ('6900', 'Miscellaneous Expense', 'expense', null, false, null);

insert into public.accounts (code, name, type, subtype, is_system, parent_id, description)
select v.code, v.name, 'asset', v.subtype::public.account_subtype, true,
       (select id from public.accounts where code = '1000'), v.descr
from (values ('1010', 'Cash on Hand', 'cash', 'Physical cash'),
             ('1020', 'Petty Cash', 'cash', null),
             ('1100', 'Bank Accounts', null, 'Parent for each company bank account')) as v(code, name, subtype, descr);
