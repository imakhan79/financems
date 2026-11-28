-- =============================================================================
-- ABC Enterprise — Finance Management System
-- Double-entry schema: chart_of_accounts, entities (banks/vendors/customers),
-- expense_heads, vouchers + voucher_lines (BPV/CPV/BRV/CRV/JV/SI/OB),
-- invoices, receipt allocations, reports, RLS.
--
-- Invariants enforced by the database:
--   * A voucher line is a strictly positive debit OR credit, never both.
--   * Every voucher has >= 2 lines and SUM(debit) = SUM(credit) (deferred, at COMMIT).
--   * Posted lines are immutable; vouchers are never deleted, only voided.
--   * Voided vouchers are excluded from every balance and report.
--   * AR/AP lines must be tagged with a matching customer/vendor (sub-ledgers).
--   * Nothing posts on or before company_settings.lock_date.
--   * Clients never write vouchers directly: SECURITY DEFINER functions only.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('admin', 'accountant', 'viewer');
create type public.account_type as enum ('asset', 'liability', 'equity', 'revenue', 'expense');
create type public.account_subtype as enum (
  'cash', 'bank', 'accounts_receivable', 'accounts_payable', 'opening_balance_equity',
  'retained_earnings', 'sales_tax_payable', 'sales_discount'
);
create type public.entity_type as enum ('bank', 'vendor', 'customer');
create type public.voucher_type as enum ('BPV', 'CPV', 'BRV', 'CRV', 'JV', 'SI', 'OB');
create type public.voucher_status as enum ('posted', 'void');
create type public.invoice_status as enum ('draft', 'issued', 'void');
create type public.instrument_type as enum ('cheque', 'online_transfer', 'pay_order', 'cash', 'other');
create type public.expense_category as enum (
  'cost_of_sales', 'administrative', 'selling_distribution', 'financial', 'other'
);

-- ---------------------------------------------------------------------------
-- Users, roles, settings
-- ---------------------------------------------------------------------------
create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text,
  full_name  text,
  role       public.app_role not null default 'viewer',
  created_at timestamptz not null default now()
);

create or replace function public.current_app_role() returns public.app_role
language sql stable security definer set search_path = '' as
$$ select role from public.profiles where id = (select auth.uid()) $$;

create or replace function public.can_read() returns boolean
language sql stable security definer set search_path = '' as
$$ select public.current_app_role() is not null $$;

create or replace function public.can_write() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce(public.current_app_role() in ('admin', 'accountant'), false) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce(public.current_app_role() = 'admin', false) $$;

-- First sign-up becomes admin; later sign-ups are read-only until promoted.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('profiles.first_admin'));
  insert into public.profiles (id, email, full_name, role)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          case when exists (select 1 from public.profiles) then 'viewer' else 'admin' end::public.app_role);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.company_settings (
  id                      smallint primary key default 1 check (id = 1),
  company_name            text not null default 'ABC Enterprise',
  address                 text,
  phone                   text,
  email                   text,
  ntn                     text,
  strn                    text,
  base_currency           char(3) not null default 'PKR',
  fiscal_year_start_month smallint not null default 7 check (fiscal_year_start_month between 1 and 12),
  lock_date               date,
  default_tax_rate        numeric(5, 2) not null default 18 check (default_tax_rate between 0 and 100),
  invoice_terms           text default 'Payment due within the agreed credit period.',
  updated_at              timestamptz not null default now()
);
insert into public.company_settings default values;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger company_settings_updated before update on public.company_settings
  for each row execute function public.set_updated_at();

create or replace function public.fiscal_year_start(p_date date) returns date
language sql stable set search_path = '' as $$
  select make_date(
    case when extract(month from p_date) >= s.fiscal_year_start_month
         then extract(year from p_date)::int else extract(year from p_date)::int - 1 end,
    s.fiscal_year_start_month, 1)
  from public.company_settings s where s.id = 1
$$;

create or replace function public.fiscal_year_label(p_date date) returns text
language sql stable set search_path = '' as $$
  select case when s.fiscal_year_start_month = 1 then extract(year from p_date)::text
              else extract(year from public.fiscal_year_start(p_date))::text || '-' ||
                   right((extract(year from public.fiscal_year_start(p_date))::int + 1)::text, 2) end
  from public.company_settings s where s.id = 1
$$;

-- ---------------------------------------------------------------------------
-- Chart of accounts
-- ---------------------------------------------------------------------------
create table public.chart_of_accounts (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[0-9]{3,8}$'),
  name        text not null check (length(trim(name)) > 0),
  type        public.account_type not null,
  subtype     public.account_subtype,
  parent_id   uuid references public.chart_of_accounts (id) on delete restrict,
  is_group    boolean not null default false,   -- group (header) accounts can't take postings
  description text,
  is_active   boolean not null default true,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index coa_parent_idx on public.chart_of_accounts (parent_id);
create index coa_type_idx on public.chart_of_accounts (type);
create unique index coa_unique_singletons on public.chart_of_accounts (subtype)
  where subtype in ('opening_balance_equity', 'retained_earnings', 'sales_tax_payable', 'sales_discount');

create or replace function public.coa_validate() returns trigger
language plpgsql set search_path = '' as $$
declare v_parent public.chart_of_accounts;
begin
  if (new.subtype in ('cash', 'bank', 'accounts_receivable') and new.type <> 'asset')
     or (new.subtype in ('accounts_payable', 'sales_tax_payable') and new.type <> 'liability')
     or (new.subtype in ('opening_balance_equity', 'retained_earnings') and new.type <> 'equity')
     or (new.subtype = 'sales_discount' and new.type <> 'revenue') then
    raise exception 'Subtype % is not valid for a % account', new.subtype, new.type;
  end if;
  if new.is_group and new.subtype is not null and new.subtype <> 'bank' then
    raise exception 'Group accounts cannot carry a control subtype';
  end if;
  if new.parent_id is not null then
    select * into v_parent from public.chart_of_accounts where id = new.parent_id;
    if new.parent_id = new.id then raise exception 'An account cannot be its own parent'; end if;
    if not v_parent.is_group then raise exception 'Parent % is not a group account', v_parent.code; end if;
    if v_parent.type <> new.type then raise exception 'Parent account must be of type %', new.type; end if;
  end if;
  -- Direct client writes may not create/alter system-managed classifications.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and (new.is_system or new.subtype in
        ('bank', 'opening_balance_equity', 'retained_earnings', 'sales_tax_payable', 'sales_discount')) then
      raise exception 'This kind of account is created by the system';
    end if;
    if tg_op = 'UPDATE' and (new.is_system <> old.is_system or new.subtype is distinct from old.subtype) then
      raise exception 'Account subtype and system flag cannot be changed directly';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if old.is_system and (new.code <> old.code or new.type <> old.type or new.is_group <> old.is_group) then
      raise exception 'System account % code/type cannot be changed', old.code;
    end if;
    if (new.type <> old.type or (new.is_group and not old.is_group))
       and exists (select 1 from public.voucher_lines where account_id = old.id) then
      raise exception 'Account % has postings; its type or group flag cannot change', old.code;
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

create or replace function public.coa_protect_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.is_system then raise exception 'System account % cannot be deleted', old.code; end if;
  return old;
end $$;

-- ---------------------------------------------------------------------------
-- Entities: banks, vendors, customers (one directory, typed)
-- ---------------------------------------------------------------------------
create table public.entities (
  id                 uuid primary key default gen_random_uuid(),
  entity_type        public.entity_type not null,
  code               text not null check (code ~ '^[A-Z0-9-]{2,20}$'),
  name               text not null check (length(trim(name)) > 0),
  contact_person     text,
  email              text,
  phone              text,
  address            text,
  ntn                text,
  strn               text,
  payment_terms_days integer not null default 30 check (payment_terms_days between 0 and 365),
  credit_limit       numeric(18, 2) check (credit_limit >= 0),
  control_account_id uuid not null references public.chart_of_accounts (id),
  opening_balance    numeric(18, 2) not null default 0,
  opening_date       date not null default current_date,
  is_active          boolean not null default true,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (entity_type, code),
  unique (id, entity_type)
);
create unique index entities_bank_gl_unique on public.entities (control_account_id) where entity_type = 'bank';
create index entities_type_idx on public.entities (entity_type);

create table public.bank_details (
  entity_id      uuid primary key,
  entity_type    public.entity_type not null default 'bank' check (entity_type = 'bank'),
  bank_name      text not null,
  account_title  text not null,
  account_number text not null,
  iban           text,
  branch         text,
  swift_code     text,
  currency       char(3) not null default 'PKR',
  updated_at     timestamptz not null default now(),
  foreign key (entity_id, entity_type) references public.entities (id, entity_type) on delete cascade,
  unique (bank_name, account_number)
);

create or replace function public.entities_validate() returns trigger
language plpgsql set search_path = '' as $$
declare v_sub public.account_subtype;
begin
  select subtype into v_sub from public.chart_of_accounts where id = new.control_account_id;
  if (new.entity_type = 'vendor' and v_sub is distinct from 'accounts_payable')
     or (new.entity_type = 'customer' and v_sub is distinct from 'accounts_receivable')
     or (new.entity_type = 'bank' and v_sub is distinct from 'bank') then
    raise exception 'Control account does not match a % entity', new.entity_type;
  end if;
  if new.entity_type <> 'bank' and new.opening_balance < 0 then
    raise exception 'Opening balance for a % cannot be negative', new.entity_type;
  end if;
  if tg_op = 'UPDATE' then
    if new.entity_type <> old.entity_type or new.code <> old.code
       or new.control_account_id <> old.control_account_id
       or new.opening_balance <> old.opening_balance or new.opening_date <> old.opening_date then
      raise exception 'Type, code, control account and opening balance are fixed; post a JV to adjust';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger entities_validate before insert or update on public.entities
  for each row execute function public.entities_validate();
create trigger bank_details_updated before update on public.bank_details
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Expense heads: operational expense categorisation over expense GL accounts
-- ---------------------------------------------------------------------------
create table public.expense_heads (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null unique references public.chart_of_accounts (id) on delete cascade,
  category       public.expense_category not null,
  monthly_budget numeric(18, 2) check (monthly_budget >= 0),
  description    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create or replace function public.expense_heads_validate() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.chart_of_accounts
                 where id = new.account_id and type = 'expense' and not is_group) then
    raise exception 'An expense head must map to a postable expense account';
  end if;
  if tg_op = 'UPDATE' then
    if new.account_id <> old.account_id then raise exception 'Expense head account cannot change'; end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger expense_heads_validate before insert or update on public.expense_heads
  for each row execute function public.expense_heads_validate();

-- ---------------------------------------------------------------------------
-- Vouchers (header) and voucher_lines (debit/credit splits)
-- ---------------------------------------------------------------------------
create table public.voucher_sequences (
  series      text not null,
  fiscal_year text not null,
  last_no     integer not null default 0,
  primary key (series, fiscal_year)
);

create table public.vouchers (
  id                   uuid primary key default gen_random_uuid(),
  voucher_type         public.voucher_type not null,
  voucher_no           text not null unique,
  fiscal_year          text not null,
  voucher_date         date not null,
  entity_id            uuid references public.entities (id) on delete restrict,       -- payee / payer
  cash_bank_account_id uuid references public.chart_of_accounts (id) on delete restrict,
  instrument_type      public.instrument_type,
  instrument_no        text,
  instrument_date      date,
  narration            text,
  total_amount         numeric(18, 2) not null default 0,
  status               public.voucher_status not null default 'posted',
  created_by           uuid references auth.users (id) default auth.uid(),
  created_at           timestamptz not null default now(),
  voided_at            timestamptz,
  voided_by            uuid references auth.users (id),
  void_reason          text,
  constraint vouchers_cash_bank_required check (
    (voucher_type in ('BPV', 'CPV', 'BRV', 'CRV')) = (cash_bank_account_id is not null)),
  constraint vouchers_void_consistent check ((status = 'void') = (voided_at is not null))
);
create index vouchers_date_idx on public.vouchers (voucher_date);
create index vouchers_type_date_idx on public.vouchers (voucher_type, voucher_date);
create index vouchers_entity_idx on public.vouchers (entity_id);

create table public.voucher_lines (
  id          uuid primary key default gen_random_uuid(),
  voucher_id  uuid not null references public.vouchers (id) on delete restrict,
  line_no     smallint not null,
  account_id  uuid not null references public.chart_of_accounts (id) on delete restrict,
  entity_id   uuid references public.entities (id) on delete restrict,                -- sub-ledger tag
  debit       numeric(18, 2) not null default 0 check (debit >= 0),
  credit      numeric(18, 2) not null default 0 check (credit >= 0),
  narration   text,
  constraint voucher_lines_one_side check ((debit > 0 and credit = 0) or (credit > 0 and debit = 0)),
  unique (voucher_id, line_no)
);
create index voucher_lines_voucher_idx on public.voucher_lines (voucher_id);
create index voucher_lines_account_idx on public.voucher_lines (account_id);
create index voucher_lines_entity_idx on public.voucher_lines (entity_id) where entity_id is not null;

create or replace function public.check_lock_date(p_date date) returns void
language plpgsql stable set search_path = '' as $$
declare v_lock date;
begin
  select lock_date into v_lock from public.company_settings where id = 1;
  if v_lock is not null and p_date <= v_lock then
    raise exception 'The books are locked up to %; choose a later date', v_lock;
  end if;
end $$;

create or replace function public.vouchers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Vouchers cannot be deleted; void them instead'; end if;
  if tg_op = 'INSERT' then
    perform public.check_lock_date(new.voucher_date);
    return new;
  end if;
  if old.status = 'void' then raise exception 'Voided vouchers cannot be changed'; end if;
  if (to_jsonb(new) - array['status', 'voided_at', 'voided_by', 'void_reason', 'total_amount'])
     <> (to_jsonb(old) - array['status', 'voided_at', 'voided_by', 'void_reason', 'total_amount']) then
    raise exception 'Posted vouchers are immutable';
  end if;
  if new.status = 'void' then perform public.check_lock_date(old.voucher_date); end if;
  return new;
end $$;
create trigger vouchers_guard before insert or update or delete on public.vouchers
  for each row execute function public.vouchers_guard();

create or replace function public.voucher_lines_validate() returns trigger
language plpgsql set search_path = '' as $$
declare v_acc public.chart_of_accounts; v_ent public.entity_type;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Voucher lines are immutable; void the voucher instead';
  end if;
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not v_acc.is_active then raise exception 'Account % is inactive', v_acc.code; end if;
  if v_acc.is_group then raise exception 'Account % is a group account and cannot be posted to', v_acc.code; end if;
  if new.entity_id is not null then
    select entity_type into v_ent from public.entities where id = new.entity_id;
  end if;
  if v_acc.subtype = 'accounts_receivable' and v_ent is distinct from 'customer' then
    raise exception 'Lines on % must name a customer', v_acc.name;
  end if;
  if v_acc.subtype = 'accounts_payable' and v_ent is distinct from 'vendor' then
    raise exception 'Lines on % must name a vendor', v_acc.name;
  end if;
  return new;
end $$;
create trigger voucher_lines_validate before insert or update or delete on public.voucher_lines
  for each row execute function public.voucher_lines_validate();

-- Deferred balance check, once per touched voucher at COMMIT.
create or replace function public.voucher_assert_balanced() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_dr numeric; v_cr numeric; v_n int;
begin
  if tg_table_name = 'vouchers' then v_id := new.id; else v_id := new.voucher_id; end if;
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) into v_dr, v_cr, v_n
  from public.voucher_lines where voucher_id = v_id;
  if v_n < 2 then raise exception 'Voucher must have at least two lines'; end if;
  if v_dr <> v_cr then raise exception 'Voucher is unbalanced: debits % vs credits %', v_dr, v_cr; end if;
  return null;
end $$;
create constraint trigger voucher_lines_balanced after insert on public.voucher_lines
  deferrable initially deferred for each row execute function public.voucher_assert_balanced();
create constraint trigger vouchers_balanced after insert on public.vouchers
  deferrable initially deferred for each row execute function public.voucher_assert_balanced();

-- ---------------------------------------------------------------------------
-- Sales invoices
-- ---------------------------------------------------------------------------
create table public.invoices (
  id             uuid primary key default gen_random_uuid(),
  invoice_no     text unique,                  -- assigned on issue (= SI voucher number)
  customer_id    uuid not null,
  customer_type  public.entity_type not null default 'customer' check (customer_type = 'customer'),
  invoice_date   date not null default current_date,
  due_date       date not null default current_date,
  status         public.invoice_status not null default 'draft',
  subtotal       numeric(18, 2) not null default 0,
  discount_total numeric(18, 2) not null default 0,
  tax_total      numeric(18, 2) not null default 0,
  total          numeric(18, 2) not null default 0,
  notes          text,
  terms          text,
  voucher_id     uuid unique references public.vouchers (id),
  issued_at      timestamptz,
  created_by     uuid references auth.users (id) default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (customer_id, customer_type) references public.entities (id, entity_type) on delete restrict,
  check (due_date >= invoice_date)
);
create index invoices_customer_idx on public.invoices (customer_id);
create index invoices_status_idx on public.invoices (status, due_date);

create table public.invoice_lines (
  id                 uuid primary key default gen_random_uuid(),
  invoice_id         uuid not null references public.invoices (id) on delete cascade,
  line_no            smallint not null,
  description        text not null check (length(trim(description)) > 0),
  revenue_account_id uuid not null references public.chart_of_accounts (id),
  quantity           numeric(14, 3) not null check (quantity > 0),
  unit_price         numeric(18, 2) not null check (unit_price >= 0),
  discount_pct       numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  tax_rate           numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  gross_amount       numeric(18, 2) generated always as (round(quantity * unit_price, 2)) stored,
  discount_amount    numeric(18, 2) generated always as (round(round(quantity * unit_price, 2) * discount_pct / 100, 2)) stored,
  tax_amount         numeric(18, 2) generated always as (
    round((round(quantity * unit_price, 2) - round(round(quantity * unit_price, 2) * discount_pct / 100, 2)) * tax_rate / 100, 2)) stored,
  line_total         numeric(18, 2) generated always as (
    round(quantity * unit_price, 2) - round(round(quantity * unit_price, 2) * discount_pct / 100, 2)
    + round((round(quantity * unit_price, 2) - round(round(quantity * unit_price, 2) * discount_pct / 100, 2)) * tax_rate / 100, 2)) stored,
  unique (invoice_id, line_no)
);

create table public.invoice_allocations (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete restrict,
  voucher_id uuid not null references public.vouchers (id) on delete restrict,
  amount     numeric(18, 2) not null check (amount > 0),
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (invoice_id, voucher_id)
);
create index invoice_allocations_voucher_idx on public.invoice_allocations (voucher_id);

create or replace function public.invoices_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    if tg_op = 'DELETE' then return old; end if;
    return new;  -- system functions (issue/void/recalc)
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Only draft invoices can be deleted'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.invoice_no := null; new.voucher_id := null; new.issued_at := null;
    new.subtotal := 0; new.discount_total := 0; new.tax_total := 0; new.total := 0;
    return new;
  end if;
  if old.status <> 'draft' then raise exception 'Issued invoices cannot be edited; void and re-issue'; end if;
  new.status := old.status; new.invoice_no := old.invoice_no; new.voucher_id := old.voucher_id;
  new.issued_at := old.issued_at; new.subtotal := old.subtotal; new.discount_total := old.discount_total;
  new.tax_total := old.tax_total; new.total := old.total; new.updated_at := now();
  return new;
end $$;
create trigger invoices_guard before insert or update or delete on public.invoices
  for each row execute function public.invoices_guard();

create or replace function public.invoice_lines_guard() returns trigger
language plpgsql set search_path = '' as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if (select status from public.invoices where id = v_inv) <> 'draft' then
    raise exception 'Lines of an issued invoice cannot change';
  end if;
  if tg_op <> 'DELETE' and not exists (
      select 1 from public.chart_of_accounts
      where id = new.revenue_account_id and type = 'revenue' and not is_group and is_active
        and subtype is distinct from 'sales_discount') then
    raise exception 'Choose an active revenue account for each line';
  end if;
  return coalesce(new, old);
end $$;
create trigger invoice_lines_guard before insert or update or delete on public.invoice_lines
  for each row execute function public.invoice_lines_guard();

create or replace function public.invoice_recalc() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  update public.invoices i set
    subtotal = t.gross, discount_total = t.disc, tax_total = t.tax, total = t.total, updated_at = now()
  from (select coalesce(sum(gross_amount), 0) gross, coalesce(sum(discount_amount), 0) disc,
               coalesce(sum(tax_amount), 0) tax, coalesce(sum(line_total), 0) total
        from public.invoice_lines where invoice_id = v_inv) t
  where i.id = v_inv and i.status = 'draft';
  return null;
end $$;
create trigger invoice_lines_recalc after insert or update or delete on public.invoice_lines
  for each row execute function public.invoice_recalc();

create trigger coa_validate before insert or update on public.chart_of_accounts
  for each row execute function public.coa_validate();
create trigger coa_protect_delete before delete on public.chart_of_accounts
  for each row execute function public.coa_protect_delete();

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  table_name  text not null,
  record_id   text,
  action      text not null,
  changed_by  uuid default auth.uid(),
  changed_at  timestamptz not null default now(),
  old_data    jsonb,
  new_data    jsonb
);
create index audit_log_record_idx on public.audit_log (table_name, record_id);

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_row jsonb := coalesce(to_jsonb(new), to_jsonb(old));
begin
  insert into public.audit_log (table_name, record_id, action, old_data, new_data)
  values (tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'entity_id'), lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

create trigger audit_coa after insert or update or delete on public.chart_of_accounts for each row execute function public.audit_row();
create trigger audit_entities after insert or update or delete on public.entities for each row execute function public.audit_row();
create trigger audit_bank_details after insert or update or delete on public.bank_details for each row execute function public.audit_row();
create trigger audit_expense_heads after insert or update or delete on public.expense_heads for each row execute function public.audit_row();
create trigger audit_vouchers after insert or update on public.vouchers for each row execute function public.audit_row();
create trigger audit_invoices after update of status or delete on public.invoices for each row execute function public.audit_row();
create trigger audit_settings after update on public.company_settings for each row execute function public.audit_row();
create trigger audit_profiles after update of role on public.profiles for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Posting engine
-- ---------------------------------------------------------------------------
create or replace function public.next_number(p_series text, p_date date) returns text
language plpgsql set search_path = '' as $$
declare v_fy text := public.fiscal_year_label(p_date); v_no int;
begin
  insert into public.voucher_sequences (series, fiscal_year, last_no) values (p_series, v_fy, 1)
  on conflict (series, fiscal_year) do update set last_no = public.voucher_sequences.last_no + 1
  returning last_no into v_no;
  return p_series || '-' || v_fy || '-' || lpad(v_no::text, 5, '0');
end $$;

-- Internal: writes a voucher + lines. p_lines = [{account_id, debit, credit, entity_id?, narration?}]
create or replace function public._post_voucher(
  p_type public.voucher_type, p_date date, p_lines jsonb,
  p_entity_id uuid default null, p_cash_bank_account_id uuid default null,
  p_narration text default null, p_instrument_type public.instrument_type default null,
  p_instrument_no text default null, p_instrument_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid; v_line jsonb; v_i int := 0; v_d numeric; v_c numeric; v_dr numeric := 0; v_cr numeric := 0;
  v_net numeric; v_cb public.chart_of_accounts; v_header_type public.entity_type; v_ent uuid; v_sub public.account_subtype;
begin
  if p_date is null then raise exception 'Voucher date is required'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
    raise exception 'Add at least one line';
  end if;
  if p_entity_id is not null then
    select entity_type into v_header_type from public.entities where id = p_entity_id and is_active;
    if v_header_type is null then raise exception 'Party not found or inactive'; end if;
  end if;

  if p_type in ('BPV', 'CPV', 'BRV', 'CRV') then
    select * into v_cb from public.chart_of_accounts where id = p_cash_bank_account_id;
    if p_type in ('BPV', 'BRV') and v_cb.subtype is distinct from 'bank' then
      raise exception '% needs a bank account', p_type;
    end if;
    if p_type in ('CPV', 'CRV') and v_cb.subtype is distinct from 'cash' then
      raise exception '% needs a cash account', p_type;
    end if;
  end if;

  insert into public.vouchers (voucher_type, voucher_no, fiscal_year, voucher_date, entity_id, cash_bank_account_id,
                               instrument_type, instrument_no, instrument_date, narration)
  values (p_type, public.next_number(p_type::text, p_date), public.fiscal_year_label(p_date), p_date, p_entity_id,
          p_cash_bank_account_id, p_instrument_type, nullif(trim(p_instrument_no), ''), p_instrument_date,
          nullif(trim(p_narration), ''))
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_i := v_i + 1;
    v_d := round(coalesce(nullif(v_line ->> 'debit', '')::numeric, 0), 2);
    v_c := round(coalesce(nullif(v_line ->> 'credit', '')::numeric, 0), 2);
    if v_d < 0 or v_c < 0 then raise exception 'Line %: amounts cannot be negative', v_i; end if;
    if (v_d > 0) = (v_c > 0) then raise exception 'Line %: enter a debit or a credit, not both or neither', v_i; end if;
    v_ent := nullif(v_line ->> 'entity_id', '')::uuid;
    -- Untagged AR/AP lines inherit the voucher's party when the type matches.
    if v_ent is null and v_header_type in ('customer', 'vendor') then
      select subtype into v_sub from public.chart_of_accounts where id = (v_line ->> 'account_id')::uuid;
      if (v_sub = 'accounts_receivable' and v_header_type = 'customer')
         or (v_sub = 'accounts_payable' and v_header_type = 'vendor') then
        v_ent := p_entity_id;
      end if;
    end if;
    insert into public.voucher_lines (voucher_id, line_no, account_id, entity_id, debit, credit, narration)
    values (v_id, v_i, (v_line ->> 'account_id')::uuid, v_ent, v_d, v_c, nullif(trim(v_line ->> 'narration'), ''));
    v_dr := v_dr + v_d; v_cr := v_cr + v_c;
  end loop;

  -- Payment/receipt vouchers: the cash/bank side is generated from the net of the lines.
  if p_type in ('BPV', 'CPV') then
    v_net := v_dr - v_cr;
    if v_net <= 0 then raise exception 'A payment voucher must pay out a positive amount'; end if;
    v_i := v_i + 1;
    insert into public.voucher_lines (voucher_id, line_no, account_id, credit, narration)
    values (v_id, v_i, p_cash_bank_account_id, v_net, nullif(trim(p_narration), ''));
    v_cr := v_cr + v_net;
  elsif p_type in ('BRV', 'CRV') then
    v_net := v_cr - v_dr;
    if v_net <= 0 then raise exception 'A receipt voucher must bring in a positive amount'; end if;
    v_i := v_i + 1;
    insert into public.voucher_lines (voucher_id, line_no, account_id, debit, narration)
    values (v_id, v_i, p_cash_bank_account_id, v_net, nullif(trim(p_narration), ''));
    v_dr := v_dr + v_net;
  end if;

  if v_i < 2 then raise exception 'A voucher needs at least two lines'; end if;
  if v_dr <> v_cr then raise exception 'Voucher is unbalanced: debits % vs credits %', v_dr, v_cr; end if;
  update public.vouchers set total_amount = v_dr where id = v_id;
  return v_id;
end $$;

create or replace function public._allocate(p_voucher_id uuid, p_invoice_id uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare v_inv public.invoices; v_v public.vouchers; v_avail numeric; v_open numeric; v_amt numeric := round(p_amount, 2);
begin
  if v_amt <= 0 then raise exception 'Allocation must be positive'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if v_inv.status is distinct from 'issued' then raise exception 'Invoice is not issued'; end if;
  select * into v_v from public.vouchers where id = p_voucher_id for update;
  if v_v.status is distinct from 'posted' or v_v.voucher_type not in ('BRV', 'CRV', 'JV') then
    raise exception 'Only posted receipt or journal vouchers can be applied to invoices';
  end if;
  select coalesce(sum(l.credit - l.debit), 0) - coalesce((select sum(amount) from public.invoice_allocations
                                                          where voucher_id = p_voucher_id), 0)
    into v_avail
  from public.voucher_lines l join public.chart_of_accounts a on a.id = l.account_id
  where l.voucher_id = p_voucher_id and a.subtype = 'accounts_receivable' and l.entity_id = v_inv.customer_id;
  if v_amt > v_avail then
    raise exception 'Only % of this voucher is unapplied for this customer', greatest(v_avail, 0);
  end if;
  select v_inv.total - coalesce(sum(al.amount), 0) into v_open
  from public.invoice_allocations al join public.vouchers v on v.id = al.voucher_id and v.status = 'posted'
  where al.invoice_id = p_invoice_id;
  if v_amt > v_open then raise exception 'Invoice % has only % outstanding', v_inv.invoice_no, v_open; end if;
  insert into public.invoice_allocations (invoice_id, voucher_id, amount) values (p_invoice_id, p_voucher_id, v_amt);
end $$;

-- PUBLIC: Payment (BPV/CPV), Receipt (BRV/CRV) and Journal (JV) vouchers.
-- p_allocations (receipts/JV only) = [{invoice_id, amount}]
create or replace function public.post_voucher(
  p_voucher_type public.voucher_type, p_voucher_date date, p_lines jsonb,
  p_cash_bank_account_id uuid default null, p_entity_id uuid default null, p_narration text default null,
  p_instrument_type public.instrument_type default null, p_instrument_no text default null,
  p_instrument_date date default null, p_allocations jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_a jsonb;
begin
  if not public.can_write() then raise exception 'Not authorised to post vouchers' using errcode = '42501'; end if;
  if p_voucher_type not in ('BPV', 'CPV', 'BRV', 'CRV', 'JV') then
    raise exception 'Voucher type % is created by the system', p_voucher_type;
  end if;
  if p_voucher_type = 'JV' and jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal voucher needs at least two lines';
  end if;
  v_id := public._post_voucher(p_voucher_type, p_voucher_date, p_lines, p_entity_id, p_cash_bank_account_id,
                               p_narration, p_instrument_type, p_instrument_no, p_instrument_date);
  for v_a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    perform public._allocate(v_id, (v_a ->> 'invoice_id')::uuid, (v_a ->> 'amount')::numeric);
  end loop;
  return v_id;
end $$;

create or replace function public.allocate_receipt(p_voucher_id uuid, p_invoice_id uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._allocate(p_voucher_id, p_invoice_id, p_amount);
end $$;

create or replace function public.void_voucher(p_voucher_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.vouchers;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to void a voucher'; end if;
  select * into v from public.vouchers where id = p_voucher_id for update;
  if not found then raise exception 'Voucher not found'; end if;
  if v.status = 'void' then raise exception 'Voucher % is already void', v.voucher_no; end if;
  if v.voucher_type = 'OB' and not public.is_admin() then raise exception 'Only an admin can void opening balances'; end if;
  if v.voucher_type = 'SI' then
    if exists (select 1 from public.invoice_allocations al join public.vouchers rv on rv.id = al.voucher_id
               join public.invoices i on i.id = al.invoice_id
               where i.voucher_id = v.id and rv.status = 'posted') then
      raise exception 'Receipts are applied to this invoice; void those receipts first';
    end if;
    update public.invoices set status = 'void', updated_at = now() where voucher_id = v.id;
  end if;
  update public.vouchers set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason)
  where id = v.id;
end $$;

create or replace function public.issue_invoice(p_invoice_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_inv public.invoices; v_cust public.entities; v_lines jsonb; v_vid uuid; v_no text;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found'; end if;
  if v_inv.status <> 'draft' then raise exception 'Invoice is already %', v_inv.status; end if;
  if v_inv.total <= 0 then raise exception 'Invoice total must be greater than zero'; end if;
  select * into v_cust from public.entities where id = v_inv.customer_id;
  if not v_cust.is_active then raise exception 'Customer % is inactive', v_cust.name; end if;

  select jsonb_agg(x) into v_lines from (
    select jsonb_build_object('account_id', v_cust.control_account_id, 'debit', v_inv.total,
                              'entity_id', v_cust.id, 'narration', 'Invoice to ' || v_cust.name) x
    union all
    select jsonb_build_object('account_id', revenue_account_id, 'credit', sum(gross_amount), 'narration', 'Sales')
    from public.invoice_lines where invoice_id = v_inv.id group by revenue_account_id having sum(gross_amount) > 0
    union all
    select jsonb_build_object('account_id', (select id from public.chart_of_accounts where subtype = 'sales_discount'),
                              'debit', v_inv.discount_total, 'narration', 'Discount allowed')
    where v_inv.discount_total > 0
    union all
    select jsonb_build_object('account_id', (select id from public.chart_of_accounts where subtype = 'sales_tax_payable'),
                              'credit', v_inv.tax_total, 'narration', 'Sales tax')
    where v_inv.tax_total > 0
  ) s;

  v_vid := public._post_voucher('SI', v_inv.invoice_date, v_lines, v_cust.id, null,
                                'Sales invoice to ' || v_cust.name);
  select voucher_no into v_no from public.vouchers where id = v_vid;
  update public.invoices set status = 'issued', invoice_no = v_no, voucher_id = v_vid, issued_at = now(),
         terms = coalesce(terms, (select invoice_terms from public.company_settings where id = 1))
  where id = v_inv.id;
  return v_no;
end $$;

-- Master-data creation with opening balances (posted as OB vouchers against 3900).
create or replace function public.obe_id() returns uuid language sql stable security definer set search_path = '' as
$$ select id from public.chart_of_accounts where subtype = 'opening_balance_equity' $$;

create or replace function public.create_party(
  p_entity_type public.entity_type, p_code text, p_name text,
  p_contact_person text default null, p_email text default null, p_phone text default null,
  p_address text default null, p_ntn text default null, p_strn text default null,
  p_payment_terms_days int default 30, p_credit_limit numeric default null,
  p_opening_balance numeric default 0, p_opening_date date default current_date, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ctrl uuid; v_amt numeric := round(coalesce(p_opening_balance, 0), 2);
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_entity_type not in ('vendor', 'customer') then raise exception 'Use create_bank_account for banks'; end if;
  select id into v_ctrl from public.chart_of_accounts
  where is_system and subtype = case when p_entity_type = 'vendor' then 'accounts_payable'
                                     else 'accounts_receivable' end::public.account_subtype;
  insert into public.entities (entity_type, code, name, contact_person, email, phone, address, ntn, strn,
                               payment_terms_days, credit_limit, control_account_id, opening_balance, opening_date, notes)
  values (p_entity_type, upper(trim(p_code)), trim(p_name), nullif(trim(p_contact_person), ''), nullif(trim(p_email), ''),
          nullif(trim(p_phone), ''), nullif(trim(p_address), ''), nullif(trim(p_ntn), ''), nullif(trim(p_strn), ''),
          coalesce(p_payment_terms_days, 30), p_credit_limit, v_ctrl, v_amt, coalesce(p_opening_date, current_date),
          nullif(trim(p_notes), ''))
  returning id into v_id;
  if v_amt > 0 then
    perform public._post_voucher('OB', coalesce(p_opening_date, current_date),
      case when p_entity_type = 'vendor' then jsonb_build_array(
        jsonb_build_object('account_id', public.obe_id(), 'debit', v_amt),
        jsonb_build_object('account_id', v_ctrl, 'credit', v_amt, 'entity_id', v_id))
      else jsonb_build_array(
        jsonb_build_object('account_id', v_ctrl, 'debit', v_amt, 'entity_id', v_id),
        jsonb_build_object('account_id', public.obe_id(), 'credit', v_amt)) end,
      v_id, null, 'Opening balance: ' || trim(p_name));
  end if;
  return v_id;
end $$;

create or replace function public.create_bank_account(
  p_bank_name text, p_account_title text, p_account_number text,
  p_iban text default null, p_branch text default null, p_swift_code text default null,
  p_currency text default 'PKR', p_opening_balance numeric default 0, p_opening_date date default current_date
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_parent uuid; v_code int; v_gl uuid; v_id uuid; v_amt numeric := round(coalesce(p_opening_balance, 0), 2);
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('bank_gl_code'));
  select id into v_parent from public.chart_of_accounts where code = '1100';
  select coalesce(max(code::int), 1100) + 1 into v_code from public.chart_of_accounts where code ~ '^11[0-9]{2}$' and code <> '1100';
  if v_code > 1199 then raise exception 'Bank account code range 1101–1199 is full'; end if;
  insert into public.chart_of_accounts (code, name, type, subtype, parent_id, description)
  values (v_code::text, trim(p_bank_name) || ' - ' || right(trim(p_account_number), 4), 'asset', 'bank', v_parent,
          'Bank account: ' || trim(p_account_title))
  returning id into v_gl;
  insert into public.entities (entity_type, code, name, control_account_id, opening_balance, opening_date)
  values ('bank', 'BANK-' || v_code, trim(p_bank_name) || ' - ' || right(trim(p_account_number), 4), v_gl, v_amt,
          coalesce(p_opening_date, current_date))
  returning id into v_id;
  insert into public.bank_details (entity_id, bank_name, account_title, account_number, iban, branch, swift_code, currency)
  values (v_id, trim(p_bank_name), trim(p_account_title), trim(p_account_number), nullif(upper(trim(p_iban)), ''),
          nullif(trim(p_branch), ''), nullif(upper(trim(p_swift_code)), ''), upper(coalesce(nullif(trim(p_currency), ''), 'PKR')));
  if v_amt <> 0 then
    perform public._post_voucher('OB', coalesce(p_opening_date, current_date), jsonb_build_array(
      jsonb_build_object('account_id', v_gl, 'debit', greatest(v_amt, 0), 'credit', greatest(-v_amt, 0)),
      jsonb_build_object('account_id', public.obe_id(), 'debit', greatest(-v_amt, 0), 'credit', greatest(v_amt, 0))),
      v_id, null, 'Opening balance: ' || trim(p_bank_name));
  end if;
  return v_id;
end $$;

create or replace function public.create_expense_head(
  p_name text, p_category public.expense_category, p_monthly_budget numeric default null, p_description text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_group text; v_lo int; v_hi int; v_code int; v_acc uuid; v_id uuid;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select g, lo, hi into v_group, v_lo, v_hi from (values
    ('cost_of_sales'::public.expense_category, '5000', 5001, 5999),
    ('administrative', '6000', 6001, 6499),
    ('selling_distribution', '6500', 6501, 6999),
    ('financial', '7000', 7001, 7499),
    ('other', '7500', 7501, 7999)) m(c, g, lo, hi) where c = p_category;
  perform pg_advisory_xact_lock(hashtext('expense_head_code'));
  select coalesce(max(code::int) + 10 - (max(code::int) % 10), v_lo + 9) into v_code
  from public.chart_of_accounts where code ~ '^[0-9]{4}$' and code::int between v_lo and v_hi;
  if v_code > v_hi then
    select min(s) into v_code from generate_series(v_lo, v_hi) s
    where not exists (select 1 from public.chart_of_accounts where code = s::text);
  end if;
  if v_code is null then raise exception 'No free account codes left in this category'; end if;
  insert into public.chart_of_accounts (code, name, type, parent_id, description)
  values (v_code::text, trim(p_name), 'expense', (select id from public.chart_of_accounts where code = v_group),
          nullif(trim(p_description), ''))
  returning id into v_acc;
  insert into public.expense_heads (account_id, category, monthly_budget, description)
  values (v_acc, p_category, p_monthly_budget, nullif(trim(p_description), ''))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Reporting views (security_invoker: caller's RLS applies). Voided vouchers excluded.
-- ---------------------------------------------------------------------------
create view public.posted_lines with (security_invoker = true) as
  select l.*, v.voucher_type, v.voucher_no, v.voucher_date, v.entity_id as voucher_entity_id, v.narration as voucher_narration,
         v.created_at as voucher_created_at
  from public.voucher_lines l join public.vouchers v on v.id = l.voucher_id
  where v.status = 'posted';

create view public.account_balances with (security_invoker = true) as
  select a.id, a.code, a.name, a.type, a.subtype, a.parent_id, a.is_group, a.is_active, a.is_system,
         coalesce(sum(p.debit), 0)::numeric(18, 2) as total_debit,
         coalesce(sum(p.credit), 0)::numeric(18, 2) as total_credit,
         (case when a.type in ('asset', 'expense') then coalesce(sum(p.debit - p.credit), 0)
               else coalesce(sum(p.credit - p.debit), 0) end)::numeric(18, 2) as balance
  from public.chart_of_accounts a left join public.posted_lines p on p.account_id = a.id
  group by a.id;

create view public.entity_balances with (security_invoker = true) as
  select e.id, e.entity_type, e.code, e.name, e.email, e.phone, e.payment_terms_days, e.credit_limit, e.is_active,
         (case e.entity_type
            when 'vendor' then coalesce((select sum(p.credit - p.debit) from public.posted_lines p
                                         where p.entity_id = e.id and p.account_id = e.control_account_id), 0)
            when 'customer' then coalesce((select sum(p.debit - p.credit) from public.posted_lines p
                                           where p.entity_id = e.id and p.account_id = e.control_account_id), 0)
            else coalesce((select sum(p.debit - p.credit) from public.posted_lines p
                           where p.account_id = e.control_account_id), 0) end)::numeric(18, 2) as balance
  from public.entities e;

create view public.bank_accounts_view with (security_invoker = true) as
  select e.id, e.code, e.control_account_id, a.code as gl_code, e.opening_balance, e.opening_date, e.is_active,
         b.bank_name, b.account_title, b.account_number, b.iban, b.branch, b.swift_code, b.currency, eb.balance
  from public.entities e
  join public.bank_details b on b.entity_id = e.id
  join public.chart_of_accounts a on a.id = e.control_account_id
  join public.entity_balances eb on eb.id = e.id
  where e.entity_type = 'bank';

create view public.invoice_register with (security_invoker = true) as
  select i.*, c.name as customer_name, c.code as customer_code,
         coalesce(r.received, 0)::numeric(18, 2) as amount_received,
         (case when i.status = 'issued' then i.total - coalesce(r.received, 0) else 0 end)::numeric(18, 2) as balance_due,
         case when i.status = 'draft' then 'draft'
              when i.status = 'void' then 'void'
              when i.total - coalesce(r.received, 0) <= 0 then 'paid'
              when i.due_date < current_date then 'overdue'
              when coalesce(r.received, 0) > 0 then 'partially_paid'
              else 'pending' end as payment_status
  from public.invoices i
  join public.entities c on c.id = i.customer_id
  left join (select al.invoice_id, sum(al.amount) received
             from public.invoice_allocations al join public.vouchers v on v.id = al.voucher_id and v.status = 'posted'
             group by al.invoice_id) r on r.invoice_id = i.id;

create view public.voucher_register with (security_invoker = true) as
  select v.*, e.name as party_name, e.entity_type as party_type, a.name as cash_bank_account_name, a.code as cash_bank_code
  from public.vouchers v
  left join public.entities e on e.id = v.entity_id
  left join public.chart_of_accounts a on a.id = v.cash_bank_account_id;

create view public.monthly_pnl with (security_invoker = true) as
  select date_trunc('month', p.voucher_date)::date as month,
         sum(case when a.type = 'revenue' then p.credit - p.debit else 0 end)::numeric(18, 2) as revenue,
         sum(case when a.type = 'expense' then p.debit - p.credit else 0 end)::numeric(18, 2) as expense
  from public.posted_lines p join public.chart_of_accounts a on a.id = p.account_id
  where a.type in ('revenue', 'expense') and p.voucher_date >= date_trunc('month', current_date) - interval '11 months'
  group by 1;

create view public.expense_head_summary with (security_invoker = true) as
  select h.id, h.account_id, a.code, a.name, a.is_active, h.category, h.monthly_budget, h.description,
         coalesce(sum(p.debit - p.credit) filter (where p.voucher_date >= date_trunc('month', current_date)), 0)::numeric(18, 2) as spent_this_month,
         coalesce(sum(p.debit - p.credit) filter (where p.voucher_date >= public.fiscal_year_start(current_date)), 0)::numeric(18, 2) as spent_fytd
  from public.expense_heads h
  join public.chart_of_accounts a on a.id = h.account_id
  left join public.posted_lines p on p.account_id = h.account_id
  group by h.id, a.id;

-- ---------------------------------------------------------------------------
-- Report functions (SECURITY INVOKER)
-- ---------------------------------------------------------------------------
create or replace function public.report_ledger(p_account_id uuid, p_from date, p_to date, p_entity_id uuid default null)
returns table (seq bigint, voucher_id uuid, voucher_no text, voucher_type public.voucher_type, voucher_date date,
               narration text, party text, debit numeric, credit numeric, balance numeric)
language sql stable set search_path = '' as $$
  with acct as (select case when type in ('asset', 'expense') then 1 else -1 end as s
                from public.chart_of_accounts where id = p_account_id),
  opening as (select coalesce(sum(debit - credit), 0) as amt from public.posted_lines
              where account_id = p_account_id and voucher_date < p_from
                and (p_entity_id is null or entity_id = p_entity_id)),
  mv as (select p.voucher_id, p.voucher_no, p.voucher_type, p.voucher_date,
                coalesce(p.narration, p.voucher_narration) as narration, e.name as party, p.debit, p.credit,
                row_number() over (order by p.voucher_date, (p.voucher_type <> 'OB'), p.voucher_created_at,
                                            p.voucher_no, p.line_no) as rn
         from public.posted_lines p
         left join public.entities e on e.id = coalesce(p.entity_id, p.voucher_entity_id)
         where p.account_id = p_account_id and p.voucher_date between p_from and p_to
           and (p_entity_id is null or p.entity_id = p_entity_id))
  select 0::bigint, null::uuid, null::text, null::public.voucher_type, p_from, 'Opening balance', null::text,
         null::numeric, null::numeric, ((select amt from opening) * (select s from acct))::numeric(18, 2)
  union all
  select rn, voucher_id, voucher_no, voucher_type, voucher_date, narration, party, debit, credit,
         (((select amt from opening) + sum(debit - credit) over (order by rn)) * (select s from acct))::numeric(18, 2)
  from mv
  order by 1
$$;

create or replace function public.report_trial_balance(p_as_of date default current_date)
returns table (account_id uuid, code text, name text, type public.account_type, debit numeric, credit numeric)
language sql stable set search_path = '' as $$
  select a.id, a.code, a.name, a.type,
         greatest(sum(p.debit - p.credit), 0)::numeric(18, 2), greatest(sum(p.credit - p.debit), 0)::numeric(18, 2)
  from public.posted_lines p join public.chart_of_accounts a on a.id = p.account_id
  where p.voucher_date <= p_as_of
  group by a.id having sum(p.debit - p.credit) <> 0
  order by a.code
$$;

create or replace function public.report_profit_and_loss(p_from date, p_to date)
returns table (section text, group_code text, group_name text, account_id uuid, code text, name text, amount numeric)
language sql stable set search_path = '' as $$
  select case when a.type = 'revenue' then 'revenue'
              when h.category = 'cost_of_sales' or g.code = '5000' then 'cost_of_sales'
              else 'operating_expense' end,
         g.code, g.name, a.id, a.code, a.name,
         (case when a.type = 'revenue' then sum(p.credit - p.debit) else sum(p.debit - p.credit) end)::numeric(18, 2)
  from public.posted_lines p
  join public.chart_of_accounts a on a.id = p.account_id
  left join public.chart_of_accounts g on g.id = a.parent_id
  left join public.expense_heads h on h.account_id = a.id
  where a.type in ('revenue', 'expense') and p.voucher_date between p_from and p_to
  group by a.id, g.id, h.category
  having sum(p.debit - p.credit) <> 0
  order by a.code
$$;

create or replace function public.report_balance_sheet(p_as_of date default current_date)
returns table (section text, group_code text, group_name text, account_id uuid, code text, name text, amount numeric)
language sql stable set search_path = '' as $$
  with bal as (
    select a.id, a.code, a.name, a.type, g.code as gcode, g.name as gname,
           sum(p.debit - p.credit) as net
    from public.posted_lines p
    join public.chart_of_accounts a on a.id = p.account_id
    left join public.chart_of_accounts g on g.id = a.parent_id
    where p.voucher_date <= p_as_of
    group by a.id, g.id),
  fy as (select public.fiscal_year_start(p_as_of) as d)
  select a.type::text, a.gcode, a.gname, a.id, a.code, a.name,
         (case when a.type = 'asset' then a.net else -a.net end)::numeric(18, 2)
  from bal a where a.type in ('asset', 'liability', 'equity') and a.net <> 0
  union all
  select 'equity', '3100', 'Retained earnings', null, null, 'Retained earnings (prior years, unclosed)',
         coalesce(sum(case when p.voucher_date < (select d from fy) then p.credit - p.debit end), 0)::numeric(18, 2)
  from public.posted_lines p join public.chart_of_accounts a on a.id = p.account_id
  where a.type in ('revenue', 'expense') and p.voucher_date <= p_as_of
  union all
  select 'equity', '3100', 'Retained earnings', null, null, 'Profit / (loss) for the current year',
         coalesce(sum(case when p.voucher_date >= (select d from fy) then p.credit - p.debit end), 0)::numeric(18, 2)
  from public.posted_lines p join public.chart_of_accounts a on a.id = p.account_id
  where a.type in ('revenue', 'expense') and p.voucher_date <= p_as_of
  order by 1, 5 nulls last
$$;

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles            enable row level security;
alter table public.company_settings    enable row level security;
alter table public.chart_of_accounts   enable row level security;
alter table public.entities            enable row level security;
alter table public.bank_details        enable row level security;
alter table public.expense_heads       enable row level security;
alter table public.voucher_sequences   enable row level security;
alter table public.vouchers            enable row level security;
alter table public.voucher_lines       enable row level security;
alter table public.invoices            enable row level security;
alter table public.invoice_lines       enable row level security;
alter table public.invoice_allocations enable row level security;
alter table public.audit_log           enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy profiles_admin_update on public.profiles for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy settings_read on public.company_settings for select to authenticated using ((select public.can_read()));
create policy settings_admin_update on public.company_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy audit_admin_read on public.audit_log for select to authenticated using ((select public.is_admin()));

do $$
declare t text;
begin
  foreach t in array array['chart_of_accounts', 'entities', 'bank_details', 'expense_heads', 'vouchers',
                           'voucher_lines', 'invoices', 'invoice_lines', 'invoice_allocations'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read()))',
                   t || '_read', t);
  end loop;
  foreach t in array array['chart_of_accounts', 'entities', 'bank_details', 'expense_heads', 'invoices', 'invoice_lines'] loop
    execute format('create policy %I on public.%I for update to authenticated using ((select public.can_write())) with check ((select public.can_write()))',
                   t || '_update', t);
  end loop;
  foreach t in array array['chart_of_accounts', 'invoices', 'invoice_lines'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.can_write()))',
                   t || '_insert', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.can_write()))',
                   t || '_delete', t);
  end loop;
end $$;

-- Table privileges for signed-in users. Granted explicitly because newer Supabase
-- projects no longer grant them by default; RLS still decides which rows are visible.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Writes that must go through functions: revoke at the privilege level too.
revoke all on all tables in schema public from anon;
revoke insert, update, delete on public.vouchers, public.voucher_lines, public.voucher_sequences,
  public.invoice_allocations, public.audit_log from authenticated;
revoke insert, delete on public.entities, public.bank_details, public.expense_heads, public.company_settings from authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.current_app_role(), public.can_read(), public.can_write(), public.is_admin(),
  public.fiscal_year_start(date), public.fiscal_year_label(date),
  public.post_voucher(public.voucher_type, date, jsonb, uuid, uuid, text, public.instrument_type, text, date, jsonb),
  public.allocate_receipt(uuid, uuid, numeric),
  public.void_voucher(uuid, text),
  public.issue_invoice(uuid),
  public.create_party(public.entity_type, text, text, text, text, text, text, text, text, int, numeric, numeric, date, text),
  public.create_bank_account(text, text, text, text, text, text, text, numeric, date),
  public.create_expense_head(text, public.expense_category, numeric, text),
  public.report_ledger(uuid, date, date, uuid),
  public.report_trial_balance(date),
  public.report_profit_and_loss(date, date),
  public.report_balance_sheet(date)
to authenticated;

-- ---------------------------------------------------------------------------
-- Seed: chart of accounts and expense heads
-- ---------------------------------------------------------------------------
insert into public.chart_of_accounts (code, name, type, subtype, is_group, is_system) values
  ('1000', 'Current Assets', 'asset', null, true, true),
  ('1500', 'Non-Current Assets', 'asset', null, true, true),
  ('2000', 'Current Liabilities', 'liability', null, true, true),
  ('2500', 'Non-Current Liabilities', 'liability', null, true, true),
  ('3000', 'Equity', 'equity', null, true, true),
  ('4000', 'Revenue', 'revenue', null, true, true),
  ('5000', 'Cost of Sales', 'expense', null, true, true),
  ('6000', 'Administrative Expenses', 'expense', null, true, true),
  ('6500', 'Selling & Distribution Expenses', 'expense', null, true, true),
  ('7000', 'Financial Charges', 'expense', null, true, true),
  ('7500', 'Other Expenses', 'expense', null, true, true);

insert into public.chart_of_accounts (code, name, type, subtype, is_group, is_system, parent_id)
select v.code, v.name, v.type::public.account_type, v.subtype::public.account_subtype, v.is_group, v.is_system,
       (select id from public.chart_of_accounts where code = v.parent)
from (values
  ('1010', 'Cash in Hand', 'asset', 'cash', false, true, '1000'),
  ('1020', 'Petty Cash', 'asset', 'cash', false, true, '1000'),
  ('1100', 'Bank Accounts', 'asset', null, true, true, '1000'),
  ('1200', 'Trade Receivables', 'asset', 'accounts_receivable', false, true, '1000'),
  ('1300', 'Inventory', 'asset', null, false, false, '1000'),
  ('1400', 'Advances & Prepayments', 'asset', null, false, false, '1000'),
  ('1450', 'Input Sales Tax', 'asset', null, false, false, '1000'),
  ('1510', 'Property, Plant & Equipment', 'asset', null, false, false, '1500'),
  ('1590', 'Accumulated Depreciation', 'asset', null, false, false, '1500'),
  ('2010', 'Trade Payables', 'liability', 'accounts_payable', false, true, '2000'),
  ('2100', 'Accrued Liabilities', 'liability', null, false, false, '2000'),
  ('2200', 'Sales Tax Payable', 'liability', 'sales_tax_payable', false, true, '2000'),
  ('2300', 'Withholding Tax Payable', 'liability', null, false, false, '2000'),
  ('2510', 'Long-term Financing', 'liability', null, false, false, '2500'),
  ('3010', 'Owner''s Capital', 'equity', null, false, false, '3000'),
  ('3020', 'Drawings', 'equity', null, false, false, '3000'),
  ('3100', 'Retained Earnings', 'equity', 'retained_earnings', false, true, '3000'),
  ('3900', 'Opening Balance Equity', 'equity', 'opening_balance_equity', false, true, '3000'),
  ('4010', 'Sales Revenue', 'revenue', null, false, false, '4000'),
  ('4020', 'Service Revenue', 'revenue', null, false, false, '4000'),
  ('4090', 'Sales Discounts', 'revenue', 'sales_discount', false, true, '4000'),
  ('4900', 'Other Income', 'revenue', null, false, false, '4000')
) as v(code, name, type, subtype, is_group, is_system, parent);

-- Expense accounts and their heads. Plain VALUES (no temp table): the Supabase SQL
-- editor may not keep temp tables between statements.
insert into public.chart_of_accounts (code, name, type, parent_id)
select v.code, v.name, 'expense', (select id from public.chart_of_accounts where code = v.grp)
from (values
  ('5010', 'Cost of Goods Sold', '5000'),
  ('6010', 'Salaries & Wages', '6000'),
  ('6020', 'Rent', '6000'),
  ('6030', 'Utilities', '6000'),
  ('6040', 'Office Supplies', '6000'),
  ('6050', 'Repairs & Maintenance', '6000'),
  ('6060', 'Professional Fees', '6000'),
  ('6070', 'Depreciation', '6000'),
  ('6510', 'Advertising & Marketing', '6500'),
  ('6520', 'Travel & Conveyance', '6500'),
  ('6530', 'Freight Outward', '6500'),
  ('7010', 'Bank Charges', '7000'),
  ('7020', 'Markup / Interest', '7000'),
  ('7510', 'Miscellaneous Expenses', '7500')
) as v(code, name, grp);

insert into public.expense_heads (account_id, category)
select a.id, v.cat::public.expense_category
from (values
  ('5010', 'cost_of_sales'),
  ('6010', 'administrative'),
  ('6020', 'administrative'),
  ('6030', 'administrative'),
  ('6040', 'administrative'),
  ('6050', 'administrative'),
  ('6060', 'administrative'),
  ('6070', 'administrative'),
  ('6510', 'selling_distribution'),
  ('6520', 'selling_distribution'),
  ('6530', 'selling_distribution'),
  ('7010', 'financial'),
  ('7020', 'financial'),
  ('7510', 'other')
) as v(code, cat)
join public.chart_of_accounts a on a.code = v.code;

-- Backfill profiles for users who signed up before this migration ran
-- (the earliest becomes admin, the rest viewers).
insert into public.profiles (id, email, full_name, role)
select u.id, u.email,
       coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1)),
       case when row_number() over (order by u.created_at) = 1
                 and not exists (select 1 from public.profiles) then 'admin' else 'viewer' end::public.app_role
from auth.users u
on conflict (id) do nothing;
