-- =============================================================================
-- Odoo-style chart of accounts: detailed account types, code-prefix groups, reconciliation,
-- allowed journals, default taxes, tags, opening balances, merge, import and history.
-- Run 20261230000001_off_balance_account_type.sql first, as a separate execution.
-- =============================================================================

create type public.account_detail_type as enum (
  'asset_receivable', 'asset_cash', 'asset_current', 'asset_non_current', 'asset_prepayments', 'asset_fixed',
  'liability_payable', 'liability_credit_card', 'liability_current', 'liability_non_current',
  'equity', 'equity_unaffected',
  'income', 'income_other',
  'expense', 'expense_other', 'expense_depreciation', 'expense_direct_cost',
  'off_balance'
);

create or replace function public.account_base_type(p public.account_detail_type) returns public.account_type
language sql immutable set search_path = '' as $$
  select (case when p::text like 'asset%' then 'asset' when p::text like 'liability%' then 'liability'
               when p::text like 'equity%' then 'equity' when p::text like 'income%' then 'revenue'
               when p::text like 'expense%' then 'expense' else 'off_balance' end)::public.account_type
$$;

create or replace function public.account_default_detail(p_type public.account_type, p_subtype public.account_subtype)
returns public.account_detail_type
language sql immutable set search_path = '' as $$
  select (case when p_subtype in ('cash', 'bank') then 'asset_cash'
               when p_subtype = 'accounts_receivable' then 'asset_receivable'
               when p_subtype = 'accounts_payable' then 'liability_payable'
               when p_subtype = 'retained_earnings' then 'equity_unaffected'
               when p_type = 'asset' then 'asset_current' when p_type = 'liability' then 'liability_current'
               when p_type = 'equity' then 'equity' when p_type = 'revenue' then 'income'
               when p_type = 'expense' then 'expense' else 'off_balance' end)::public.account_detail_type
$$;

alter table public.chart_of_accounts
  add column detail_type           public.account_detail_type,
  add column code_from             text,
  add column code_to               text,
  add column allow_reconcile       boolean not null default false,
  add column allowed_voucher_types public.voucher_type[],
  add column default_tax_rate      numeric(5, 2),
  add column tags                  text[] not null default '{}';

-- Backfill without running the validation trigger or flooding the audit log.
alter table public.chart_of_accounts disable trigger user;
update public.chart_of_accounts set detail_type = public.account_default_detail(type, subtype);
update public.chart_of_accounts c set detail_type = v.d::public.account_detail_type
from (values
  ('1400', 'asset', 'asset_prepayments'), ('1500', 'asset', 'asset_non_current'),
  ('1510', 'asset', 'asset_fixed'), ('1590', 'asset', 'asset_fixed'),
  ('2500', 'liability', 'liability_non_current'), ('2510', 'liability', 'liability_non_current'),
  ('4900', 'revenue', 'income_other'),
  ('5000', 'expense', 'expense_direct_cost'), ('6070', 'expense', 'expense_depreciation'),
  ('7500', 'expense', 'expense_other'), ('7510', 'expense', 'expense_other')
) v(code, base, d)
where c.code = v.code and c.type::text = v.base and c.subtype is null;
-- The P&L already reported everything under 5000, and every cost-of-sales head, as cost of sales.
update public.chart_of_accounts c set detail_type = 'expense_direct_cost'
where c.type = 'expense' and not c.is_group
  and (exists (select 1 from public.chart_of_accounts g where g.id = c.parent_id and g.code = '5000')
       or exists (select 1 from public.expense_heads h where h.account_id = c.id and h.category = 'cost_of_sales'));
update public.chart_of_accounts set allow_reconcile = true
where subtype in ('accounts_receivable', 'accounts_payable') and not is_group;
update public.chart_of_accounts c set code_from = v.f, code_to = v.t
from (values
  ('1000', '10', '14'), ('1100', '11', '11'), ('1500', '15', '19'), ('2000', '20', '24'), ('2500', '25', '29'),
  ('3000', '30', '39'), ('4000', '40', '49'), ('5000', '50', '59'), ('6000', '60', '64'), ('6500', '65', '69'),
  ('7000', '70', '74'), ('7500', '75', '79')) v(code, f, t)
where c.code = v.code and c.is_group;
alter table public.chart_of_accounts enable trigger user;

alter table public.chart_of_accounts
  alter column detail_type set not null,
  add constraint coa_detail_matches_type check (type = public.account_base_type(detail_type)),
  add constraint coa_code_range check (
    (code_from is null and code_to is null)
    or (is_group and code_from is not null and code_to is not null
        and code_from ~ '^[0-9]{1,8}$' and code_to ~ '^[0-9]{1,8}$'
        and length(code_from) = length(code_to) and code_from <= code_to)),
  add constraint coa_default_tax_rate check (default_tax_rate between 0 and 100),
  add constraint coa_tags_limit check (cardinality(tags) <= 20);
create index coa_tags_idx on public.chart_of_accounts using gin (tags);

-- ---------------------------------------------------------------------------
-- Reconciliation: groups of journal items on one account that net to zero
-- ---------------------------------------------------------------------------
create table public.account_reconciliations (
  id         uuid primary key default gen_random_uuid(),
  number     bigint generated always as identity unique,
  account_id uuid not null references public.chart_of_accounts (id) on delete restrict,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index account_reconciliations_account_idx on public.account_reconciliations (account_id);
create table public.account_reconciliation_lines (
  line_id           uuid primary key references public.voucher_lines (id) on delete restrict,
  reconciliation_id uuid not null references public.account_reconciliations (id) on delete cascade
);
create index account_reconciliation_lines_rec_idx on public.account_reconciliation_lines (reconciliation_id);
alter table public.account_reconciliations enable row level security;
alter table public.account_reconciliation_lines enable row level security;
create policy account_reconciliations_read on public.account_reconciliations
  for select to authenticated using ((select public.can_read()));
create policy account_reconciliation_lines_read on public.account_reconciliation_lines
  for select to authenticated using ((select public.can_read()));
revoke all on public.account_reconciliations, public.account_reconciliation_lines from anon, authenticated;
grant select on public.account_reconciliations, public.account_reconciliation_lines to authenticated;

-- ---------------------------------------------------------------------------
-- Account rules
-- ---------------------------------------------------------------------------
create or replace function public.coa_validate() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_parent public.chart_of_accounts;
  v_client boolean := current_user in ('authenticated', 'anon');
  v_up uuid; v_depth int := 0; v_posted boolean;
begin
  if tg_op = 'INSERT' then
    -- Direct client writes may not create system-managed classifications.
    if v_client and (new.is_system or new.subtype in
        ('bank', 'opening_balance_equity', 'retained_earnings', 'sales_tax_payable', 'sales_discount')) then
      raise exception 'This kind of account is created by the system';
    end if;
    -- No parent given: file the account under the narrowest matching code-prefix group.
    if new.parent_id is null and not new.is_group then
      select g.id into new.parent_id from public.chart_of_accounts g
      where g.is_group and g.code_from is not null
        and left(new.code, length(g.code_from)) between g.code_from and g.code_to
        and length(new.code) >= length(g.code_from)
        and g.type = case when new.detail_type is null then new.type else public.account_base_type(new.detail_type) end
      order by length(g.code_from) desc, g.code_to::int - g.code_from::int, g.code limit 1;
    end if;
    if new.detail_type is null then
      -- Bank accounts and expense heads: take the group's detailed type where it fits.
      select case when new.subtype is null and g.type = new.type then g.detail_type end into new.detail_type
      from public.chart_of_accounts g where g.id = new.parent_id;
      new.detail_type := coalesce(new.detail_type, public.account_default_detail(new.type, new.subtype));
    end if;
    new.type := public.account_base_type(new.detail_type);
  else
    if v_client and (new.is_system <> old.is_system
        or (new.subtype is distinct from old.subtype and new.detail_type = old.detail_type)) then
      raise exception 'Account subtype and system flag cannot be changed directly';
    end if;
    if new.detail_type <> old.detail_type then new.type := public.account_base_type(new.detail_type);
    elsif new.type <> old.type then new.detail_type := public.account_default_detail(new.type, null);
    end if;
    if (old.is_system or old.subtype = 'bank')
       and (new.code <> old.code or new.type <> old.type or new.detail_type <> old.detail_type or new.is_group <> old.is_group) then
      raise exception 'Account % is managed by the system; its code and type cannot be changed', old.code;
    end if;
  end if;

  -- The control subtype follows the detailed type, except on system and bank-linked accounts.
  if not new.is_system and new.subtype is distinct from 'bank' then
    if new.detail_type = 'equity_unaffected' then
      raise exception 'There can only be one Current Year Earnings account';
    end if;
    new.subtype := case when new.is_group then null
                        when new.detail_type = 'asset_cash' then 'cash'
                        when new.detail_type = 'asset_receivable' then 'accounts_receivable'
                        when new.detail_type = 'liability_payable' then 'accounts_payable' end::public.account_subtype;
  end if;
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
    if new.parent_id = new.id then raise exception 'An account cannot be its own parent'; end if;
    select * into v_parent from public.chart_of_accounts where id = new.parent_id;
    if not v_parent.is_group then raise exception 'Parent % is not a group account', v_parent.code; end if;
    if v_parent.type <> new.type then raise exception 'Parent account must be of type %', new.type; end if;
    v_up := v_parent.parent_id;
    while v_up is not null and v_depth < 50 loop
      if v_up = new.id then raise exception 'Group % is already below this account', v_parent.code; end if;
      select parent_id into v_up from public.chart_of_accounts where id = v_up;
      v_depth := v_depth + 1;
    end loop;
  end if;

  if not new.is_group then new.code_from := null; new.code_to := null; end if;
  if new.is_group then
    new.allow_reconcile := false; new.allowed_voucher_types := null; new.default_tax_rate := null;
  elsif new.subtype in ('accounts_receivable', 'accounts_payable') then new.allow_reconcile := true;
  elsif new.detail_type in ('asset_cash', 'off_balance') then new.allow_reconcile := false;
  end if;
  if new.type <> 'revenue' then new.default_tax_rate := null; end if;
  if cardinality(new.allowed_voucher_types) = 0 then new.allowed_voucher_types := null; end if;
  if new.is_system and new.allowed_voucher_types is not null then
    raise exception 'System account % must accept every journal', new.code;
  end if;
  if not new.is_active and new.is_system
     and new.subtype is not null and new.subtype <> 'cash' then
    raise exception 'System account % is needed for posting and cannot be archived', new.code;
  end if;

  if tg_op = 'UPDATE' then
    if (new.type <> old.type or (old.is_group and not new.is_group))
       and exists (select 1 from public.chart_of_accounts where parent_id = old.id) then
      raise exception 'Group % still has sub-accounts; move them first', old.code;
    end if;
    if new.type <> old.type or new.subtype is distinct from old.subtype or (new.is_group and not old.is_group) then
      select exists (select 1 from public.voucher_lines where account_id = old.id) into v_posted;
      if v_posted then
        raise exception 'Account % has postings; it cannot move to that type or become a group', old.code;
      end if;
    end if;
    if old.allow_reconcile and not new.allow_reconcile
       and exists (select 1 from public.account_reconciliations where account_id = old.id) then
      raise exception 'Account % has reconciled items; undo those before turning reconciliation off', old.code;
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

-- True only inside merge_accounts(); clients hold no write privilege on voucher tables either way.
create or replace function public._merging_accounts() returns boolean
language sql stable set search_path = '' as $$
  select current_user not in ('authenticated', 'anon')
     and coalesce(current_setting('app.merging_accounts', true), '') = 'on'
$$;

create or replace function public.vouchers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Vouchers cannot be deleted; void them instead'; end if;
  if tg_op = 'INSERT' then
    perform public.check_lock_date(new.voucher_date);
    return new;
  end if;
  if public._merging_accounts()
     and to_jsonb(new) - 'cash_bank_account_id' = to_jsonb(old) - 'cash_bank_account_id' then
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

create or replace function public.voucher_lines_validate() returns trigger
language plpgsql set search_path = '' as $$
declare v_acc public.chart_of_accounts; v_ent public.entity_type; v_type public.voucher_type;
begin
  if tg_op = 'UPDATE' and public._merging_accounts()
     and to_jsonb(new) - 'account_id' = to_jsonb(old) - 'account_id' then
    return new;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'Voucher lines are immutable; void the voucher instead';
  end if;
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not v_acc.is_active then raise exception 'Account % is inactive', v_acc.code; end if;
  if v_acc.is_group then raise exception 'Account % is a group account and cannot be posted to', v_acc.code; end if;
  if v_acc.allowed_voucher_types is not null then
    select voucher_type into v_type from public.vouchers where id = new.voucher_id;
    if not v_type = any (v_acc.allowed_voucher_types) then
      raise exception 'Account % · % does not accept % vouchers', v_acc.code, v_acc.name, v_type;
    end if;
  end if;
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

create or replace function public.invoice_lines_guard() returns trigger
language plpgsql set search_path = '' as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if tg_op = 'UPDATE' and public._merging_accounts() then return new; end if;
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

-- Off-balance vouchers must stay entirely off balance, or the balance sheet would not balance.
create or replace function public.voucher_assert_balanced() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_dr numeric; v_cr numeric; v_n int; v_off int;
begin
  if tg_table_name = 'vouchers' then v_id := new.id; else v_id := new.voucher_id; end if;
  select coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0), count(*), count(*) filter (where a.type = 'off_balance')
    into v_dr, v_cr, v_n, v_off
  from public.voucher_lines l join public.chart_of_accounts a on a.id = l.account_id where l.voucher_id = v_id;
  if v_n < 2 then raise exception 'Voucher must have at least two lines'; end if;
  if v_dr <> v_cr then raise exception 'Voucher is unbalanced: debits % vs credits %', v_dr, v_cr; end if;
  if v_off not in (0, v_n) then
    raise exception 'Off-balance accounts cannot be mixed with other accounts in one voucher';
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Reconcile / unreconcile
-- ---------------------------------------------------------------------------
create or replace function public.reconcile_lines(p_line_ids uuid[]) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_acc public.chart_of_accounts; v_n int; v_accounts int; v_parties int; v_net numeric; v_id uuid; v_no bigint; v_aid uuid;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select count(*), count(distinct account_id), count(distinct coalesce(entity_id::text, '')), sum(debit - credit),
         (array_agg(account_id))[1]
    into v_n, v_accounts, v_parties, v_net, v_aid
  from public.posted_lines where id = any (p_line_ids);
  if v_n < 2 or v_n <> (select count(distinct x) from unnest(p_line_ids) x) then
    raise exception 'Select at least two posted journal items';
  end if;
  if v_accounts > 1 then raise exception 'Journal items must be on the same account'; end if;
  -- Shares a lock with merges and changes to the account's settings.
  select * into v_acc from public.chart_of_accounts where id = v_aid for share;
  if not v_acc.allow_reconcile then raise exception 'Account % does not allow reconciliation', v_acc.code; end if;
  if v_acc.subtype in ('accounts_receivable', 'accounts_payable') and v_parties > 1 then
    raise exception 'Journal items must belong to the same party';
  end if;
  if exists (select 1 from public.account_reconciliation_lines where line_id = any (p_line_ids)) then
    raise exception 'Some of these journal items are already reconciled';
  end if;
  if v_net <> 0 then raise exception 'Debits and credits differ by %; they must match', abs(v_net); end if;
  insert into public.account_reconciliations (account_id) values (v_aid) returning id, number into v_id, v_no;
  insert into public.account_reconciliation_lines (line_id, reconciliation_id) select distinct x, v_id from unnest(p_line_ids) x;
  return v_no;
end $$;

create or replace function public.unreconcile(p_reconciliation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  delete from public.account_reconciliations where id = p_reconciliation_id;
  if not found then raise exception 'Reconciliation not found'; end if;
end $$;

-- Voiding a voucher breaks any match its lines were part of.
create or replace function public.vouchers_unreconcile_on_void() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.account_reconciliations r using public.account_reconciliation_lines rl, public.voucher_lines l
  where rl.reconciliation_id = r.id and l.id = rl.line_id and l.voucher_id = new.id;
  return null;
end $$;
create trigger vouchers_unreconcile_on_void after update of status on public.vouchers
  for each row when (new.status = 'void' and old.status <> 'void') execute function public.vouchers_unreconcile_on_void();

-- ---------------------------------------------------------------------------
-- Opening balances: posts the difference to the wanted opening as one OB voucher
-- p_items = [{account_id, debit, credit}]
-- ---------------------------------------------------------------------------
create or replace function public.set_opening_balances(p_date date, p_items jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_item jsonb; v_acc public.chart_of_accounts; v_want numeric; v_diff numeric; v_net numeric := 0; v_lines jsonb := '[]';
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('opening_balances'));
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_acc from public.chart_of_accounts where id = (v_item ->> 'account_id')::uuid;
    if not found then raise exception 'Account not found'; end if;
    v_want := round(coalesce((v_item ->> 'debit')::numeric, 0) - coalesce((v_item ->> 'credit')::numeric, 0), 2);
    select v_want - coalesce(sum(debit - credit), 0) into v_diff
    from public.posted_lines where account_id = v_acc.id and voucher_type = 'OB';
    continue when v_diff = 0;
    if v_acc.is_group then raise exception 'Group % cannot have an opening balance', v_acc.code; end if;
    if v_acc.subtype in ('accounts_receivable', 'accounts_payable') then
      raise exception 'Set opening balances for % on each customer or vendor', v_acc.name;
    end if;
    if v_acc.subtype in ('bank', 'opening_balance_equity') or v_acc.type = 'off_balance' then
      raise exception 'The opening balance of % · % cannot be set here', v_acc.code, v_acc.name;
    end if;
    v_lines := v_lines || jsonb_build_object('account_id', v_acc.id, 'debit', greatest(v_diff, 0),
                                             'credit', greatest(-v_diff, 0), 'narration', 'Opening balance');
    v_net := v_net + v_diff;
  end loop;
  if jsonb_array_length(v_lines) = 0 then return null; end if;
  if v_net <> 0 then
    v_lines := v_lines || jsonb_build_object('account_id', public.obe_id(), 'debit', greatest(-v_net, 0),
                                             'credit', greatest(v_net, 0), 'narration', 'Balancing entry');
  end if;
  return public._post_voucher('OB', p_date, v_lines, null, null, 'Opening balances (chart of accounts setup)');
end $$;

-- Setup screen: saves edited/new accounts and their opening balances in one transaction.
-- p_rows = [{id?, code, name, detail_type, opening_debit?, opening_credit?}]. Runs as the caller, so RLS applies.
create or replace function public.save_account_setup(p_date date, p_rows jsonb) returns integer
language plpgsql set search_path = '' as $$
declare v jsonb; v_id uuid; v_n int := 0; v_open jsonb := '[]';
begin
  for v in select * from jsonb_array_elements(p_rows) loop
    begin
      if v ->> 'id' is null then
        insert into public.chart_of_accounts (code, name, type, detail_type)
        values (v ->> 'code', v ->> 'name', public.account_base_type((v ->> 'detail_type')::public.account_detail_type),
                (v ->> 'detail_type')::public.account_detail_type)
        returning id into v_id;
      else
        v_id := null;
        update public.chart_of_accounts
        set code = v ->> 'code', name = v ->> 'name', detail_type = (v ->> 'detail_type')::public.account_detail_type
        where id = (v ->> 'id')::uuid returning id into v_id;
        if v_id is null then raise exception 'not found, or you are not allowed to change it'; end if;
      end if;
    exception
      when unique_violation then raise exception 'Code % is already used', v ->> 'code' using errcode = '23505';
      when raise_exception then raise exception 'Account %: %', v ->> 'code', sqlerrm;
    end;
    if v ? 'opening_debit' or v ? 'opening_credit' then
      v_open := v_open || jsonb_build_object('account_id', v_id, 'debit', v -> 'opening_debit', 'credit', v -> 'opening_credit');
    end if;
    v_n := v_n + 1;
  end loop;
  if jsonb_array_length(v_open) > 0 then perform public.set_opening_balances(p_date, v_open); end if;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Import: create or update by code. Keys missing from a row leave the existing value alone.
-- ---------------------------------------------------------------------------
create or replace function public.import_accounts(p_rows jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare v jsonb; a public.chart_of_accounts; v_i int := 0; v_new int := 0; v_upd int := 0; v_parent uuid;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  for v in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    begin
      select * into a from public.chart_of_accounts where code = v ->> 'code';
      if found then
        update public.chart_of_accounts set
          name = coalesce(v ->> 'name', name),
          detail_type = coalesce((v ->> 'detail_type')::public.account_detail_type, detail_type),
          is_group = coalesce((v ->> 'is_group')::boolean, is_group),
          code_from = coalesce(v ->> 'code_from', code_from), code_to = coalesce(v ->> 'code_to', code_to),
          allow_reconcile = coalesce((v ->> 'allow_reconcile')::boolean, allow_reconcile),
          default_tax_rate = coalesce((v ->> 'default_tax_rate')::numeric, default_tax_rate),
          tags = case when v ? 'tags' then array(select jsonb_array_elements_text(v -> 'tags')) else tags end,
          description = coalesce(v ->> 'description', description),
          is_active = coalesce((v ->> 'is_active')::boolean, is_active)
        where id = a.id;
        v_upd := v_upd + 1;
      else
        if v ->> 'name' is null or v ->> 'detail_type' is null then
          raise exception 'a new account needs a name and a type';
        end if;
        insert into public.chart_of_accounts (code, name, type, detail_type, is_group, code_from, code_to,
                                              allow_reconcile, default_tax_rate, tags, description, is_active)
        values (v ->> 'code', v ->> 'name', public.account_base_type((v ->> 'detail_type')::public.account_detail_type),
                (v ->> 'detail_type')::public.account_detail_type, coalesce((v ->> 'is_group')::boolean, false),
                v ->> 'code_from', v ->> 'code_to', coalesce((v ->> 'allow_reconcile')::boolean, false),
                (v ->> 'default_tax_rate')::numeric,
                case when v ? 'tags' then array(select jsonb_array_elements_text(v -> 'tags')) else '{}' end,
                v ->> 'description', coalesce((v ->> 'is_active')::boolean, true));
        v_new := v_new + 1;
      end if;
    exception when others then raise exception 'Row % (%): %', v_i, v ->> 'code', sqlerrm;
    end;
  end loop;
  -- Second pass, so a group may appear anywhere in the file.
  v_i := 0;
  for v in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    if v ->> 'parent_code' is not null then
      begin
        select id into v_parent from public.chart_of_accounts where code = v ->> 'parent_code';
        if not found then raise exception 'parent account % does not exist', v ->> 'parent_code'; end if;
        update public.chart_of_accounts set parent_id = v_parent
        where code = v ->> 'code' and parent_id is distinct from v_parent;
      exception when others then raise exception 'Row % (%): %', v_i, v ->> 'code', sqlerrm;
      end;
    end if;
  end loop;
  return jsonb_build_object('created', v_new, 'updated', v_upd);
end $$;

-- ---------------------------------------------------------------------------
-- Merge: moves everything from the source accounts to the target, then deletes the sources
-- ---------------------------------------------------------------------------
create or replace function public.merge_accounts(p_target uuid, p_sources uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.chart_of_accounts; s public.chart_of_accounts; v_ids uuid[]; v_codes text[] := '{}'; v_lock date;
begin
  if not public.is_admin() then raise exception 'Only an admin can merge accounts' using errcode = '42501'; end if;
  select array_agg(distinct x) into v_ids from unnest(p_sources) x where x <> p_target;
  if v_ids is null then raise exception 'Select at least two accounts to merge'; end if;
  -- Lock in a fixed order. FOR UPDATE also blocks new postings, which need a key-share lock on the account.
  perform 1 from public.chart_of_accounts where id = p_target or id = any (v_ids) order by id for update;
  select * into t from public.chart_of_accounts where id = p_target;
  if not found then raise exception 'Target account not found'; end if;
  if (select count(*) from public.chart_of_accounts where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Account to merge not found';
  end if;
  select lock_date into v_lock from public.company_settings where id = 1;
  for s in select * from public.chart_of_accounts where id = any (v_ids) order by code loop
    if s.is_system or s.subtype = 'bank' or t.subtype = 'bank' then
      raise exception 'System and bank accounts cannot be merged (%)', case when t.subtype = 'bank' then t.code else s.code end;
    end if;
    if s.is_group or t.is_group then raise exception 'Group accounts cannot be merged'; end if;
    if s.detail_type <> t.detail_type or s.subtype is distinct from t.subtype then
      raise exception 'Accounts % and % have different types', t.code, s.code;
    end if;
    if exists (select 1 from public.posted_lines where account_id = s.id and voucher_date <= v_lock) then
      raise exception 'Account % has entries in the locked period (up to %)', s.code, v_lock;
    end if;
    v_codes := v_codes || (s.code || ' · ' || s.name);
  end loop;

  perform set_config('app.merging_accounts', 'on', true);
  update public.voucher_lines set account_id = p_target where account_id = any (v_ids);
  update public.vouchers set cash_bank_account_id = p_target where cash_bank_account_id = any (v_ids);
  update public.invoice_lines set revenue_account_id = p_target where revenue_account_id = any (v_ids);
  perform set_config('app.merging_accounts', 'off', true);

  if exists (select 1 from public.account_reconciliations where account_id = any (v_ids)) then
    update public.chart_of_accounts set allow_reconcile = true where id = p_target and not allow_reconcile;
    update public.account_reconciliations set account_id = p_target where account_id = any (v_ids);
  end if;
  insert into public.expense_heads (account_id, category, monthly_budget, description)
  select p_target, category, monthly_budget, description from public.expense_heads
  where account_id = any (v_ids) order by created_at limit 1
  on conflict (account_id) do nothing;
  delete from public.chart_of_accounts where id = any (v_ids);
  insert into public.audit_log (table_name, record_id, action, new_data)
  values ('chart_of_accounts', p_target::text, 'merge', jsonb_build_object('merged', v_codes));
end $$;

-- Change log of one account, readable by everyone who can read the books.
create or replace function public.account_history(p_account_id uuid)
returns table (id bigint, action text, changed_at timestamptz, changed_by text, old_data jsonb, new_data jsonb)
language sql stable security definer set search_path = '' as $$
  select l.id, l.action, l.changed_at, coalesce(p.full_name, p.email), l.old_data, l.new_data
  from public.audit_log l left join public.profiles p on p.id = l.changed_by
  where public.can_read() and l.table_name = 'chart_of_accounts' and l.record_id = p_account_id::text
  order by l.id desc limit 100
$$;

-- ---------------------------------------------------------------------------
-- Views and reports
-- ---------------------------------------------------------------------------
create view public.account_overview with (security_invoker = true) as
  select a.id, a.code, a.name, a.type, a.detail_type, a.subtype, a.parent_id, a.is_group, a.code_from, a.code_to,
         a.description, a.is_active, a.is_system, a.allow_reconcile, a.allowed_voucher_types, a.default_tax_rate, a.tags,
         (case when a.type in ('asset', 'expense') then 1 else -1 end * coalesce(p.net, 0))::numeric(18, 2) as balance,
         greatest(coalesce(p.opening, 0), 0)::numeric(18, 2) as opening_debit,
         greatest(-coalesce(p.opening, 0), 0)::numeric(18, 2) as opening_credit,
         coalesce(p.n, 0)::int as entry_count,
         exists (select 1 from public.voucher_lines l where l.account_id = a.id) as has_postings
  from public.chart_of_accounts a
  left join (select account_id, sum(debit - credit) as net, count(*) as n,
                    sum(debit - credit) filter (where voucher_type = 'OB') as opening
             from public.posted_lines group by account_id) p on p.account_id = a.id;

create view public.account_journal_items with (security_invoker = true) as
  select p.id, p.account_id, p.voucher_id, p.voucher_no, p.voucher_type, p.voucher_date, p.voucher_created_at, p.line_no,
         coalesce(p.narration, p.voucher_narration) as narration, p.entity_id, e.name as party, p.debit, p.credit,
         r.id as reconciliation_id, r.number as reconciliation_no
  from public.posted_lines p
  left join public.entities e on e.id = coalesce(p.entity_id, p.voucher_entity_id)
  left join public.account_reconciliation_lines rl on rl.line_id = p.id
  left join public.account_reconciliations r on r.id = rl.reconciliation_id;

create or replace function public.report_profit_and_loss(p_from date, p_to date)
returns table (section text, group_code text, group_name text, account_id uuid, code text, name text, amount numeric)
language sql stable set search_path = '' as $$
  select case when a.type = 'revenue' then 'revenue'
              when a.detail_type = 'expense_direct_cost' or h.category = 'cost_of_sales' then 'cost_of_sales'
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on public.account_overview, public.account_journal_items from anon, authenticated;
grant select on public.account_overview, public.account_journal_items to authenticated;

revoke execute on function
  public.account_base_type(public.account_detail_type),
  public.account_default_detail(public.account_type, public.account_subtype),
  public._merging_accounts(), public.vouchers_unreconcile_on_void(),
  public.reconcile_lines(uuid[]), public.unreconcile(uuid), public.set_opening_balances(date, jsonb),
  public.save_account_setup(date, jsonb), public.import_accounts(jsonb), public.merge_accounts(uuid, uuid[]),
  public.account_history(uuid)
from public, anon, authenticated;
-- The first three run inside triggers and checks as the calling user, so callers need them too.
grant execute on function
  public.account_base_type(public.account_detail_type),
  public.account_default_detail(public.account_type, public.account_subtype),
  public._merging_accounts(),
  public.reconcile_lines(uuid[]), public.unreconcile(uuid), public.set_opening_balances(date, jsonb),
  public.save_account_setup(date, jsonb), public.import_accounts(jsonb), public.merge_accounts(uuid, uuid[]),
  public.account_history(uuid)
to authenticated;

notify pgrst, 'reload schema';
