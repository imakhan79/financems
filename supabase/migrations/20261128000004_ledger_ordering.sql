-- Ledger running balances: order same-day entries chronologically, opening balances
-- first, instead of alphabetically by voucher number (which put "BPV" before "OB"
-- and "BRV" before "SI", producing misleading intermediate balances).

create or replace view public.posted_lines with (security_invoker = true) as
  select l.*, v.voucher_type, v.voucher_no, v.voucher_date, v.entity_id as voucher_entity_id, v.narration as voucher_narration,
         v.created_at as voucher_created_at
  from public.voucher_lines l join public.vouchers v on v.id = l.voucher_id
  where v.status = 'posted';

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

-- create or replace keeps existing grants, but re-state them so this file is self-contained.
grant select on public.posted_lines to authenticated;
grant execute on function public.report_ledger(uuid, date, date, uuid) to authenticated;

notify pgrst, 'reload schema';
