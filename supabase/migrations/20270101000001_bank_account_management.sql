-- =============================================================================
-- SAP-style bank account management: house bank / account IDs, account master data, limits,
-- signatories, cheque lots and register, bank statements, matching and reconciliation.
-- Statement amounts are signed from the company's side: positive = money in = a debit in the books.
-- =============================================================================

create type public.bank_account_type as enum ('current', 'savings', 'fixed_deposit', 'overdraft', 'other');

alter table public.bank_details
  add column house_bank      text,
  add column account_ref     text,
  add column account_type    public.bank_account_type not null default 'current',
  add column country         char(2) not null default 'PK' check (country ~ '^[A-Z]{2}$'),
  add column bank_key        text,
  add column city            text,
  add column contact_name    text,
  add column contact_phone   text,
  add column contact_email   text,
  add column opened_on       date,
  add column closed_on       date,
  add column overdraft_limit numeric(18, 2) not null default 0 check (overdraft_limit >= 0),
  add column minimum_balance numeric(18, 2) not null default 0 check (minimum_balance >= 0),
  add column payment_limit   numeric(18, 2) check (payment_limit > 0),
  add column notes           text;

-- Number existing banks HB01, HB02… and their accounts ACC01, ACC02…
alter table public.bank_details disable trigger user;
update public.bank_details b set house_bank = x.hb, account_ref = x.ref
from (select d.entity_id, 'HB' || lpad(dense_rank() over (order by lower(d.bank_name))::text, 2, '0') as hb,
             'ACC' || lpad(row_number() over (partition by lower(d.bank_name) order by e.created_at, e.id)::text, 2, '0') as ref
      from public.bank_details d join public.entities e on e.id = d.entity_id) x
where x.entity_id = b.entity_id;
alter table public.bank_details enable trigger user;
alter table public.bank_details
  alter column house_bank set not null, alter column account_ref set not null,
  add constraint bank_details_house_bank_format check (house_bank ~ '^[A-Z0-9]{2,5}$'),
  add constraint bank_details_account_ref_format check (account_ref ~ '^[A-Z0-9]{2,5}$'),
  add constraint bank_details_house_account_key unique (house_bank, account_ref);

create or replace function public.bank_details_ids() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_other text;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('bank_details_ids'));
    if new.house_bank is null then
      select house_bank into new.house_bank from public.bank_details where lower(bank_name) = lower(new.bank_name) limit 1;
      if new.house_bank is null then
        select 'HB' || lpad(min(n)::text, 2, '0') into new.house_bank from generate_series(1, 999) n
        where not exists (select 1 from public.bank_details where house_bank = 'HB' || lpad(n::text, 2, '0'));
      end if;
    end if;
    if new.account_ref is null then
      select 'ACC' || lpad(min(n)::text, 2, '0') into new.account_ref from generate_series(1, 99) n
      where not exists (select 1 from public.bank_details
                        where house_bank = new.house_bank and account_ref = 'ACC' || lpad(n::text, 2, '0'));
    end if;
  end if;
  if tg_op = 'INSERT' or new.house_bank <> old.house_bank then
    select bank_name into v_other from public.bank_details
    where house_bank = new.house_bank and entity_id <> new.entity_id and lower(bank_name) <> lower(new.bank_name) limit 1;
    if v_other is not null then raise exception 'House bank % already belongs to %', new.house_bank, v_other; end if;
  end if;
  return new;
end $$;
create trigger bank_details_ids before insert or update on public.bank_details
  for each row execute function public.bank_details_ids();

-- Create (p_id null) or update a bank account in one transaction.
create or replace function public.save_bank_account(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; v_active boolean := coalesce((p ->> 'is_active')::boolean, true); v_gl uuid;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if v_id is null then
    v_id := public.create_bank_account(p ->> 'bank_name', p ->> 'account_title', p ->> 'account_number', p ->> 'iban',
      p ->> 'branch', p ->> 'swift_code', p ->> 'currency', (p ->> 'opening_balance')::numeric, (p ->> 'opening_date')::date);
  elsif exists (select 1 from public.bank_details where entity_id = v_id and closed_on is not null) then
    raise exception 'This account is closed; reopen it before making changes';
  end if;
  update public.bank_details set
    bank_name = p ->> 'bank_name', account_title = p ->> 'account_title', account_number = p ->> 'account_number',
    iban = p ->> 'iban', branch = p ->> 'branch', swift_code = p ->> 'swift_code',
    house_bank = coalesce(p ->> 'house_bank', house_bank), account_ref = coalesce(p ->> 'account_ref', account_ref),
    account_type = (p ->> 'account_type')::public.bank_account_type, country = p ->> 'country', bank_key = p ->> 'bank_key',
    city = p ->> 'city', contact_name = p ->> 'contact_name', contact_phone = p ->> 'contact_phone',
    contact_email = p ->> 'contact_email', opened_on = (p ->> 'opened_on')::date,
    overdraft_limit = coalesce((p ->> 'overdraft_limit')::numeric, 0),
    minimum_balance = coalesce((p ->> 'minimum_balance')::numeric, 0),
    payment_limit = (p ->> 'payment_limit')::numeric, notes = p ->> 'notes'
  where entity_id = v_id;
  if not found then raise exception 'Bank account not found'; end if;
  update public.entities set is_active = v_active,
         name = (p ->> 'bank_name') || ' - ' || right(p ->> 'account_number', 4)
  where id = v_id returning control_account_id into v_gl;
  -- The ledger account follows, so the database itself refuses postings to a blocked bank account.
  update public.chart_of_accounts set is_active = v_active where id = v_gl and is_active <> v_active;
  return v_id;
end $$;

-- p_closed_on null reopens the account.
create or replace function public.close_bank_account(p_id uuid, p_closed_on date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_gl uuid; v_bal numeric; v_last date;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select control_account_id into v_gl from public.entities where id = p_id and entity_type = 'bank' for update;
  if not found then raise exception 'Bank account not found'; end if;
  if p_closed_on is not null then
    perform 1 from public.chart_of_accounts where id = v_gl for update;  -- no posting can slip in
    select coalesce(sum(debit - credit), 0), max(voucher_date) into v_bal, v_last from public.posted_lines where account_id = v_gl;
    if v_bal <> 0 then raise exception 'The balance is %; bring it to zero before closing the account', v_bal; end if;
    if p_closed_on < v_last then raise exception 'The account has entries up to %; choose that date or later', v_last; end if;
  end if;
  update public.bank_details set closed_on = p_closed_on where entity_id = p_id;
  update public.entities set is_active = p_closed_on is null where id = p_id;
  update public.chart_of_accounts set is_active = p_closed_on is null where id = v_gl;
end $$;

-- ---------------------------------------------------------------------------
-- Signatories, cheque lots, cancelled cheques: plain tables, writers only through RLS
-- ---------------------------------------------------------------------------
create table public.bank_signatories (
  id            uuid primary key default gen_random_uuid(),
  entity_id     uuid not null references public.bank_details (entity_id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  designation   text,
  signing_rule  text not null default 'jointly' check (signing_rule in ('singly', 'jointly')),
  payment_limit numeric(18, 2) check (payment_limit > 0),
  valid_from    date not null default current_date,
  valid_to      date,
  created_at    timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);
create index bank_signatories_entity_idx on public.bank_signatories (entity_id);

create table public.bank_cheque_lots (
  id          uuid primary key default gen_random_uuid(),
  entity_id   uuid not null references public.bank_details (entity_id) on delete cascade,
  first_no    bigint not null check (first_no > 0),
  last_no     bigint not null,
  digits      smallint not null check (digits between 1 and 18),
  received_on date not null default current_date,
  note        text,
  created_at  timestamptz not null default now(),
  check (last_no >= first_no and last_no - first_no < 10000)
);
create index bank_cheque_lots_entity_idx on public.bank_cheque_lots (entity_id);

create table public.bank_cheque_voids (
  id         uuid primary key default gen_random_uuid(),
  entity_id  uuid not null references public.bank_details (entity_id) on delete cascade,
  cheque_no  bigint not null check (cheque_no > 0),
  reason     text not null check (length(trim(reason)) > 0),
  voided_on  date not null default current_date,
  created_at timestamptz not null default now(),
  unique (entity_id, cheque_no)
);

-- "00123" and "123" are the same cheque; anything that isn't a plain number has no cheque number.
create or replace function public.cheque_number(p text) returns bigint
language sql immutable set search_path = '' as
$$ select case when trim(p) ~ '^[0-9]{1,18}$' then trim(p)::bigint end $$;

create or replace function public.bank_cheque_lots_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('cheques:' || new.entity_id::text));
  if exists (select 1 from public.bank_cheque_lots where entity_id = new.entity_id and id <> new.id
             and first_no <= new.last_no and last_no >= new.first_no) then
    raise exception 'These numbers overlap a cheque book that is already registered';
  end if;
  return new;
end $$;
create trigger bank_cheque_lots_validate before insert or update on public.bank_cheque_lots
  for each row execute function public.bank_cheque_lots_validate();

create or replace function public.bank_cheque_voids_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_no text;
begin
  perform pg_advisory_xact_lock(hashtext('cheques:' || new.entity_id::text));
  select v.voucher_no into v_no from public.vouchers v join public.entities e on e.control_account_id = v.cash_bank_account_id
  where e.id = new.entity_id and v.voucher_type = 'BPV' and v.instrument_type = 'cheque' and v.status = 'posted'
    and public.cheque_number(v.instrument_no) = new.cheque_no limit 1;
  if v_no is not null then raise exception 'Cheque % was used on %; void that voucher instead', new.cheque_no, v_no; end if;
  return new;
end $$;
create trigger bank_cheque_voids_validate before insert or update on public.bank_cheque_voids
  for each row execute function public.bank_cheque_voids_validate();

-- New bank payments: a cheque number can be used once, and the per-payment limit holds.
create or replace function public.vouchers_bank_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_bank public.bank_details; v_no bigint; v_used text;
begin
  select b.* into v_bank from public.bank_details b join public.entities e on e.id = b.entity_id
  where e.control_account_id = new.cash_bank_account_id;
  if not found then return null; end if;
  if tg_op = 'UPDATE' then
    if new.total_amount > v_bank.payment_limit then
      raise exception 'This payment is over the %-per-payment limit set for % %', v_bank.payment_limit, v_bank.house_bank, v_bank.account_ref;
    end if;
    return null;
  end if;
  v_no := public.cheque_number(new.instrument_no);
  if new.instrument_type is distinct from 'cheque' or v_no is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('cheques:' || v_bank.entity_id::text));
  if exists (select 1 from public.bank_cheque_voids where entity_id = v_bank.entity_id and cheque_no = v_no) then
    raise exception 'Cheque % is cancelled in the cheque register', new.instrument_no;
  end if;
  select voucher_no into v_used from public.vouchers
  where cash_bank_account_id = new.cash_bank_account_id and voucher_type = 'BPV' and instrument_type = 'cheque'
    and status = 'posted' and id <> new.id and public.cheque_number(instrument_no) = v_no limit 1;
  if v_used is not null then raise exception 'Cheque % was already used on %', new.instrument_no, v_used; end if;
  return null;
end $$;
create trigger vouchers_cheque_once after insert on public.vouchers
  for each row when (new.voucher_type = 'BPV') execute function public.vouchers_bank_rules();
create trigger vouchers_payment_limit after update of total_amount on public.vouchers
  for each row when (new.voucher_type = 'BPV' and new.status = 'posted') execute function public.vouchers_bank_rules();

-- Next unused number of each account's oldest cheque book that still has cheques.
create or replace function public.next_cheque_numbers()
returns table (entity_id uuid, account_id uuid, next_no text)
language sql stable set search_path = '' as $$
  select distinct on (l.entity_id) l.entity_id, e.control_account_id, lpad(n.no::text, greatest(l.digits, length(n.no::text)), '0')
  from public.bank_cheque_lots l
  join public.entities e on e.id = l.entity_id
  cross join lateral (
    select min(s) as no from generate_series(
      greatest(l.first_no, coalesce((select max(public.cheque_number(v.instrument_no)) + 1 from public.vouchers v
        where v.cash_bank_account_id = e.control_account_id and v.voucher_type = 'BPV' and v.instrument_type = 'cheque'
          and public.cheque_number(v.instrument_no) between l.first_no and l.last_no), 0)), l.last_no) s
    where not exists (select 1 from public.bank_cheque_voids x where x.entity_id = l.entity_id and x.cheque_no = s)) n
  where n.no is not null
  order by l.entity_id, l.received_on, l.first_no
$$;

-- ---------------------------------------------------------------------------
-- Bank statements and matching
-- ---------------------------------------------------------------------------
create table public.bank_statements (
  id              uuid primary key default gen_random_uuid(),
  entity_id       uuid not null references public.bank_details (entity_id) on delete restrict,
  statement_no    text not null check (length(trim(statement_no)) between 1 and 40),
  from_date       date not null,
  to_date         date not null,
  opening_balance numeric(18, 2) not null,
  closing_balance numeric(18, 2) not null,
  source          text not null default 'csv' check (source in ('csv', 'mt940')),
  created_by      uuid references auth.users (id) default auth.uid(),
  created_at      timestamptz not null default now(),
  check (to_date >= from_date),
  unique (entity_id, statement_no)
);
create table public.bank_statement_lines (
  id           uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.bank_statements (id) on delete cascade,
  line_no      integer not null,
  line_date    date not null,
  description  text,
  reference    text,
  amount       numeric(18, 2) not null check (amount <> 0),
  unique (statement_id, line_no)
);
-- One statement line may settle several book lines (a deposit slip); a book line clears once.
create table public.bank_statement_matches (
  voucher_line_id   uuid primary key references public.voucher_lines (id) on delete restrict,
  statement_line_id uuid not null references public.bank_statement_lines (id) on delete cascade
);
create index bank_statement_matches_line_idx on public.bank_statement_matches (statement_line_id);

create or replace function public.import_bank_statement(
  p_entity_id uuid, p_statement_no text, p_from date, p_to date, p_opening numeric, p_closing numeric, p_source text, p_lines jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_sum numeric; v_n int;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform 1 from public.bank_details where entity_id = p_entity_id for update;
  if not found then raise exception 'Bank account not found'; end if;
  if exists (select 1 from public.bank_statements where entity_id = p_entity_id and from_date <= p_to and to_date >= p_from) then
    raise exception 'A statement for some of these dates is already imported';
  end if;
  insert into public.bank_statements (entity_id, statement_no, from_date, to_date, opening_balance, closing_balance, source)
  values (p_entity_id, trim(p_statement_no), p_from, p_to, p_opening, p_closing, p_source) returning id into v_id;
  insert into public.bank_statement_lines (statement_id, line_no, line_date, description, reference, amount)
  select v_id, t.n, (t.x ->> 'date')::date, nullif(trim(t.x ->> 'description'), ''), nullif(trim(t.x ->> 'reference'), ''),
         round((t.x ->> 'amount')::numeric, 2)
  from jsonb_array_elements(p_lines) with ordinality t(x, n);
  if exists (select 1 from public.bank_statement_lines where statement_id = v_id and line_date not between p_from and p_to) then
    raise exception 'Some lines are dated outside the statement period';
  end if;
  select coalesce(sum(amount), 0), count(*) into v_sum, v_n from public.bank_statement_lines where statement_id = v_id;
  if v_n = 0 then raise exception 'The statement has no lines'; end if;
  if round(p_opening, 2) + v_sum <> round(p_closing, 2) then
    raise exception 'Opening balance plus the lines comes to %, but the closing balance is %', round(p_opening, 2) + v_sum, round(p_closing, 2);
  end if;
  return v_id;
end $$;

create or replace function public.delete_bank_statement(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  delete from public.bank_statements where id = p_id;
  if not found then raise exception 'Statement not found'; end if;
end $$;

create or replace function public.match_statement_line(p_line_id uuid, p_voucher_line_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_amount numeric; v_gl uuid; v_sum numeric; v_n int; v_ids uuid[];
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select l.amount, e.control_account_id into v_amount, v_gl
  from public.bank_statement_lines l join public.bank_statements s on s.id = l.statement_id
  join public.entities e on e.id = s.entity_id where l.id = p_line_id for update of l;
  if not found then raise exception 'Statement line not found'; end if;
  if exists (select 1 from public.bank_statement_matches where statement_line_id = p_line_id) then
    raise exception 'This statement line is already matched';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_voucher_line_ids) x;
  -- Lock the vouchers so none can be voided while being matched.
  perform 1 from public.vouchers v where v.id in (select voucher_id from public.voucher_lines where id = any (v_ids)) order by v.id for share;
  select coalesce(sum(debit - credit), 0), count(*) into v_sum, v_n
  from public.posted_lines where id = any (v_ids) and account_id = v_gl;
  if v_n = 0 or v_n <> cardinality(v_ids) then raise exception 'Choose posted entries of this bank account'; end if;
  if v_sum <> v_amount then raise exception 'The entries come to %, but the statement line is %', v_sum, v_amount; end if;
  insert into public.bank_statement_matches (voucher_line_id, statement_line_id) select x, p_line_id from unnest(v_ids) x;
exception when unique_violation then raise exception 'One of these entries is already matched';
end $$;

create or replace function public.unmatch_statement_line(p_line_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  delete from public.bank_statement_matches where statement_line_id = p_line_id;
  if not found then raise exception 'This statement line is not matched'; end if;
end $$;

-- Matches what is certain: same amount plus the cheque/reference number, or the only entry of that amount
-- within 5 days (with no competing statement line).
create or replace function public.auto_match_statement(p_statement_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare l record; v_gl uuid; v_ids uuid[]; v_n int := 0; v_pass int;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select e.control_account_id into v_gl from public.bank_statements s join public.entities e on e.id = s.entity_id where s.id = p_statement_id;
  if not found then raise exception 'Statement not found'; end if;
  for v_pass in 1..2 loop
    for l in select * from public.bank_statement_lines sl where sl.statement_id = p_statement_id
             and not exists (select 1 from public.bank_statement_matches m where m.statement_line_id = sl.id) order by line_no loop
      select array_agg(p.id) into v_ids
      from public.posted_lines p join public.vouchers v on v.id = p.voucher_id
      where p.account_id = v_gl and p.debit - p.credit = l.amount
        and not exists (select 1 from public.bank_statement_matches m where m.voucher_line_id = p.id)
        and case when v_pass = 1 then
              p.voucher_date between l.line_date - 180 and l.line_date + 5 and length(v.instrument_no) >= 3
              and (upper(ltrim(v.instrument_no, '0')) = upper(ltrim(l.reference, '0'))
                   or (' ' || regexp_replace(upper(coalesce(l.description, '') || ' ' || coalesce(l.reference, '')), '[^A-Z0-9-]+', ' ', 'g') || ' ')
                      like '% ' || replace(replace(replace(upper(v.instrument_no), '\', '\\'), '%', '\%'), '_', '\_') || ' %')
            else p.voucher_date between l.line_date - 5 and l.line_date + 5
              and not exists (select 1 from public.bank_statement_lines o where o.statement_id = p_statement_id and o.id <> l.id
                              and o.amount = l.amount and abs(o.line_date - l.line_date) <= 10
                              and not exists (select 1 from public.bank_statement_matches m where m.statement_line_id = o.id)) end;
      if cardinality(v_ids) = 1 then
        insert into public.bank_statement_matches (voucher_line_id, statement_line_id) values (v_ids[1], l.id) on conflict do nothing;
        if found then v_n := v_n + 1; end if;
      end if;
    end loop;
  end loop;
  return v_n;
end $$;

-- Books a statement line that has no entry yet (charges, profit, direct credits) and matches it.
create or replace function public.post_statement_line(p_line_id uuid, p_account_id uuid, p_entity_id uuid, p_narration text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.bank_statement_lines; v_gl uuid; v_voucher uuid; v_line uuid; v_amt numeric;
begin
  if not public.can_write() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into l from public.bank_statement_lines where id = p_line_id for update;
  if not found then raise exception 'Statement line not found'; end if;
  if exists (select 1 from public.bank_statement_matches where statement_line_id = p_line_id) then
    raise exception 'This statement line is already matched';
  end if;
  select e.control_account_id into v_gl from public.bank_statements s join public.entities e on e.id = s.entity_id where s.id = l.statement_id;
  if p_account_id = v_gl then raise exception 'Choose the other side of the entry, not the bank account itself'; end if;
  v_amt := abs(l.amount);
  v_voucher := public.post_voucher(
    case when l.amount > 0 then 'BRV' else 'BPV' end::public.voucher_type, l.line_date,
    jsonb_build_array(jsonb_build_object('account_id', p_account_id, case when l.amount > 0 then 'credit' else 'debit' end, v_amt,
                                         'narration', p_narration)),
    v_gl, p_entity_id, p_narration, 'other', left(l.reference, 60), l.line_date);
  select id into v_line from public.voucher_lines where voucher_id = v_voucher and account_id = v_gl;
  insert into public.bank_statement_matches (voucher_line_id, statement_line_id) values (v_line, p_line_id);
  return v_voucher;
end $$;

create or replace function public.vouchers_unmatch_on_void() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Every entry matched to the same statement line goes, since the rest no longer add up to it.
  delete from public.bank_statement_matches where statement_line_id in (
    select m.statement_line_id from public.bank_statement_matches m
    join public.voucher_lines l on l.id = m.voucher_line_id where l.voucher_id = new.id);
  return null;
end $$;
create trigger vouchers_unmatch_on_void after update of status on public.vouchers
  for each row when (new.status = 'void' and old.status <> 'void') execute function public.vouchers_unmatch_on_void();

-- Reconciliation at the end of one statement:
--   statement balance + deposits not on it yet - payments not presented - statement lines not booked = expected book balance.
-- Opening balances and entries dated before the first statement are taken to be in its opening balance;
-- if they are not, the gap shows as difference.
create or replace function public.bank_reconciliation(p_statement_id uuid)
returns table (as_of date, statement_balance numeric, book_balance numeric, outstanding_receipts numeric, outstanding_payments numeric,
               unbooked_receipts numeric, unbooked_payments numeric, expected_balance numeric, difference numeric)
language sql stable set search_path = '' as $$
  with s as (select st.entity_id, st.to_date, st.closing_balance, e.control_account_id as gl,
                    (select min(from_date) from public.bank_statements f where f.entity_id = st.entity_id) as first_from
             from public.bank_statements st join public.entities e on e.id = st.entity_id where st.id = p_statement_id),
  book as (select p.debit, p.credit, p.voucher_type <> 'OB' and p.voucher_date >= s.first_from and not exists (
                    select 1 from public.bank_statement_matches m join public.bank_statement_lines l on l.id = m.statement_line_id
                    where m.voucher_line_id = p.id and l.line_date <= s.to_date) as outstanding
           from s join public.posted_lines p on p.account_id = s.gl and p.voucher_date <= s.to_date),
  -- Booked later than the statement end counts as not booked yet.
  bank as (select l.amount from s join public.bank_statements st on st.entity_id = s.entity_id and st.to_date <= s.to_date
           join public.bank_statement_lines l on l.statement_id = st.id
           where not exists (select 1 from public.bank_statement_matches m join public.posted_lines p on p.id = m.voucher_line_id
                             where m.statement_line_id = l.id and p.voucher_date <= s.to_date)),
  t as (select s.to_date, s.closing_balance as st,
               coalesce((select sum(debit - credit) from book), 0) as bk,
               coalesce((select sum(debit) from book where outstanding), 0) as o_in,
               coalesce((select sum(credit) from book where outstanding), 0) as o_out,
               coalesce((select sum(amount) from bank where amount > 0), 0) as u_in,
               coalesce((select -sum(amount) from bank where amount < 0), 0) as u_out
        from s)
  select to_date, st, bk, o_in, o_out, u_in, u_out, st + o_in - o_out - u_in + u_out, bk - (st + o_in - o_out - u_in + u_out) from t
$$;

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
create view public.bank_position with (security_invoker = true) as
  select e.id, e.code, e.control_account_id, a.code as gl_code, e.opening_balance, e.opening_date, e.is_active,
         b.house_bank, b.account_ref, b.account_type, b.bank_name, b.account_title, b.account_number, b.iban, b.branch, b.swift_code,
         b.currency, b.country, b.bank_key, b.city, b.contact_name, b.contact_phone, b.contact_email, b.opened_on, b.closed_on,
         b.overdraft_limit, b.minimum_balance, b.payment_limit, b.notes,
         coalesce(p.balance, 0)::numeric(18, 2) as balance,
         (coalesce(p.balance, 0) + b.overdraft_limit)::numeric(18, 2) as available,
         st.to_date as statement_date, st.closing_balance as statement_balance,
         (select count(*) from public.bank_statement_lines l join public.bank_statements s on s.id = l.statement_id
          where s.entity_id = e.id and not exists (select 1 from public.bank_statement_matches m where m.statement_line_id = l.id))::int as unmatched_lines
  from public.entities e
  join public.bank_details b on b.entity_id = e.id
  join public.chart_of_accounts a on a.id = e.control_account_id
  left join (select account_id, sum(debit - credit) as balance from public.posted_lines group by account_id) p on p.account_id = e.control_account_id
  left join lateral (select to_date, closing_balance from public.bank_statements where entity_id = e.id order by to_date desc limit 1) st on true
  where e.entity_type = 'bank';

create view public.bank_book_lines with (security_invoker = true) as
  select p.id, e.id as entity_id, p.voucher_id, p.voucher_no, p.voucher_type, p.voucher_date, (p.debit - p.credit)::numeric(18, 2) as amount,
         coalesce(p.narration, p.voucher_narration) as narration, pe.name as party, v.instrument_type, v.instrument_no,
         m.statement_line_id, l.line_date as cleared_on
  from public.posted_lines p
  join public.entities e on e.control_account_id = p.account_id and e.entity_type = 'bank'
  join public.vouchers v on v.id = p.voucher_id
  left join public.entities pe on pe.id = v.entity_id and pe.entity_type <> 'bank'
  left join public.bank_statement_matches m on m.voucher_line_id = p.id
  left join public.bank_statement_lines l on l.id = m.statement_line_id;

create view public.bank_cheques with (security_invoker = true) as
  select v.id::text as id, e.id as entity_id, v.instrument_no as cheque_no, public.cheque_number(v.instrument_no) as cheque_number,
         v.id as voucher_id, v.voucher_no, v.voucher_date as cheque_date, pe.name as payee, v.total_amount as amount,
         case when v.status = 'void' then 'void' when b.cleared_on is not null then 'cleared' else 'outstanding' end as status,
         b.cleared_on, v.void_reason as note
  from public.vouchers v
  join public.entities e on e.control_account_id = v.cash_bank_account_id and e.entity_type = 'bank'
  left join public.entities pe on pe.id = v.entity_id
  left join public.bank_book_lines b on b.voucher_id = v.id and b.entity_id = e.id
  where v.voucher_type = 'BPV' and v.instrument_type = 'cheque'
  union all
  select x.id::text, x.entity_id, x.cheque_no::text, x.cheque_no, null, null, x.voided_on, null, null, 'cancelled', null, x.reason
  from public.bank_cheque_voids x;

create view public.bank_statement_overview with (security_invoker = true) as
  select s.*, count(l.id)::int as line_count,
         count(l.id) filter (where exists (select 1 from public.bank_statement_matches m where m.statement_line_id = l.id))::int as matched_count
  from public.bank_statements s left join public.bank_statement_lines l on l.statement_id = s.id group by s.id;

create or replace function public.bank_account_history(p_id uuid)
returns table (id bigint, table_name text, action text, changed_at timestamptz, changed_by text, old_data jsonb, new_data jsonb)
language sql stable security definer set search_path = '' as $$
  select l.id, l.table_name, l.action, l.changed_at, coalesce(p.full_name, p.email), l.old_data, l.new_data
  from public.audit_log l left join public.profiles p on p.id = l.changed_by
  where public.can_read()
    and l.table_name in ('bank_details', 'bank_signatories', 'bank_cheque_lots', 'bank_cheque_voids', 'bank_statements')
    and coalesce(l.new_data, l.old_data) ->> 'entity_id' = p_id::text
  order by l.id desc limit 100
$$;

-- ---------------------------------------------------------------------------
-- Security and audit
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['bank_signatories', 'bank_cheque_lots', 'bank_cheque_voids', 'bank_statements', 'bank_statement_lines', 'bank_statement_matches'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.can_read()))', t || '_read', t);
  end loop;
  foreach t in array array['bank_signatories', 'bank_cheque_lots', 'bank_cheque_voids'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.can_write()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.can_write())) with check ((select public.can_write()))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.can_write()))', t || '_delete', t);
  end loop;
  foreach t in array array['bank_signatories', 'bank_cheque_lots', 'bank_cheque_voids', 'bank_statements'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', 'audit_' || t, t);
  end loop;
end $$;

revoke all on public.bank_position, public.bank_book_lines, public.bank_cheques, public.bank_statement_overview from anon, authenticated;
grant select on public.bank_position, public.bank_book_lines, public.bank_cheques, public.bank_statement_overview to authenticated;

revoke execute on function
  public.bank_details_ids(), public.save_bank_account(uuid, jsonb), public.close_bank_account(uuid, date), public.cheque_number(text),
  public.bank_cheque_lots_validate(), public.bank_cheque_voids_validate(), public.vouchers_bank_rules(), public.next_cheque_numbers(),
  public.import_bank_statement(uuid, text, date, date, numeric, numeric, text, jsonb), public.delete_bank_statement(uuid),
  public.match_statement_line(uuid, uuid[]), public.unmatch_statement_line(uuid), public.auto_match_statement(uuid),
  public.post_statement_line(uuid, uuid, uuid, text), public.vouchers_unmatch_on_void(), public.bank_reconciliation(uuid),
  public.bank_account_history(uuid)
from public, anon, authenticated;
grant execute on function
  public.save_bank_account(uuid, jsonb), public.close_bank_account(uuid, date), public.cheque_number(text), public.next_cheque_numbers(),
  public.import_bank_statement(uuid, text, date, date, numeric, numeric, text, jsonb), public.delete_bank_statement(uuid),
  public.match_statement_line(uuid, uuid[]), public.unmatch_statement_line(uuid), public.auto_match_statement(uuid),
  public.post_statement_line(uuid, uuid, uuid, text), public.bank_reconciliation(uuid), public.bank_account_history(uuid)
to authenticated;

notify pgrst, 'reload schema';
