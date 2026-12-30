-- Period balances, comparisons, budgets and monthly trends per account. Read-only functions that run as
-- the caller, so RLS applies. Amounts are on each account's normal side, like account_overview.balance.

-- value: income and expense accounts report movement in the period; all others the balance at its end.
create or replace function public.account_insights(
  p_from date, p_to date, p_compare_from date default null, p_compare_to date default null)
returns table (account_id uuid, debit numeric, credit numeric, value numeric, compare_value numeric, budget numeric)
language sql stable set search_path = '' as $$
  with months as (
    -- Share of each calendar month inside the period, so part months get part of the monthly budget.
    select coalesce(sum(
             (least(p_to, (m + interval '1 month - 1 day')::date) - greatest(p_from, m::date) + 1)::numeric
             / extract(day from m + interval '1 month - 1 day')::numeric), 0) as n
    from generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') m),
  sums as (
    select p.account_id,
           sum(p.debit) filter (where p.voucher_date between p_from and p_to) as dr,
           sum(p.credit) filter (where p.voucher_date between p_from and p_to) as cr,
           sum(p.debit - p.credit) filter (where p.voucher_date <= p_to) as closing,
           sum(p.debit - p.credit) filter (where p.voucher_date between p_compare_from and p_compare_to) as cmp_net,
           sum(p.debit - p.credit) filter (where p.voucher_date <= p_compare_to) as cmp_closing
    from public.posted_lines p
    where p.voucher_date <= greatest(p_to, p_compare_to)
    group by p.account_id)
  select a.id, coalesce(s.dr, 0)::numeric(18, 2), coalesce(s.cr, 0)::numeric(18, 2),
         (sg.s * case when a.type in ('revenue', 'expense') then coalesce(s.dr, 0) - coalesce(s.cr, 0)
                      else coalesce(s.closing, 0) end)::numeric(18, 2),
         case when p_compare_to is not null then
           (sg.s * case when a.type in ('revenue', 'expense') then coalesce(s.cmp_net, 0)
                        else coalesce(s.cmp_closing, 0) end)::numeric(18, 2) end,
         (h.monthly_budget * (select n from months))::numeric(18, 2)
  from public.chart_of_accounts a
  cross join lateral (select case when a.type in ('asset', 'expense') then 1 else -1 end as s) sg
  left join sums s on s.account_id = a.id
  left join public.expense_heads h on h.account_id = a.id
  where not a.is_group
$$;

-- One value per month, oldest first, for the p_months months ending with p_to's month (cut off at p_to).
create or replace function public.account_trends(p_to date, p_months int default 12, p_account_id uuid default null)
returns table (account_id uuid, points numeric[])
language sql stable set search_path = '' as $$
  with bounds as (
    select (date_trunc('month', p_to::timestamp) - make_interval(months => least(greatest(p_months, 1), 60) - 1))::date as start),
  accounts as (
    select a.id, a.type in ('revenue', 'expense') as is_pl, case when a.type in ('asset', 'expense') then 1 else -1 end as s
    from public.chart_of_accounts a where not a.is_group and (p_account_id is null or a.id = p_account_id)),
  opening as (
    select p.account_id, sum(p.debit - p.credit) as net from public.posted_lines p
    where p.voucher_date < (select start from bounds) and (p_account_id is null or p.account_id = p_account_id)
    group by p.account_id),
  monthly as (
    select p.account_id, date_trunc('month', p.voucher_date::timestamp)::date as m, sum(p.debit - p.credit) as net
    from public.posted_lines p
    where p.voucher_date between (select start from bounds) and p_to
      and (p_account_id is null or p.account_id = p_account_id)
    group by 1, 2),
  grid as (
    select a.id, a.s, a.is_pl, g.m::date as m, coalesce(x.net, 0) as net, coalesce(o.net, 0) as opening
    from accounts a
    cross join generate_series((select start from bounds)::timestamp, p_to::timestamp, interval '1 month') g(m)
    left join monthly x on x.account_id = a.id and x.m = g.m::date
    left join opening o on o.account_id = a.id),
  vals as (
    select id, m, (s * case when is_pl then net else opening + sum(net) over (partition by id order by m) end)::numeric(18, 2) as v
    from grid)
  select id, array_agg(v order by m) from vals group by id
$$;

revoke execute on function public.account_insights(date, date, date, date), public.account_trends(date, int, uuid)
  from public, anon, authenticated;
grant execute on function public.account_insights(date, date, date, date), public.account_trends(date, int, uuid)
  to authenticated;

notify pgrst, 'reload schema';
