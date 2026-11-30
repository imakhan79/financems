-- =============================================================================
-- Demo data: Jan–Nov 2026 of day-to-day activity for ABC Enterprise.
--
-- Run once in the Supabase SQL editor (or `psql -f`), after the migrations and after
-- at least one user has signed up. Everything posts through the app's own functions
-- (create_party, create_bank_account, issue_invoice, post_voucher, void_voucher)
-- acting as the first admin, so every entry obeys the same double-entry rules as the UI.
--
-- What it creates:
--   * company details (only fields still empty) and monthly budgets on expense heads
--   * 2 bank accounts, 6 customers, 6 vendors (several with opening balances)
--   * opening position JV, a running-finance loan, monthly cash/petty-cash funding
--   * 2–3 sales invoices a month with goods + services lines, discounts and sales tax,
--     collected on varied patterns: paid, part-paid, pending and overdue
--   * credit purchases, rent with withholding tax, utilities, petty cash, freight,
--     marketing, audit fee, salaries, bank charges, loan markup, depreciation,
--     monthly sales-tax returns, quarterly WHT deposits, owner's drawings, scrap sales
--   * one voided duplicate voucher and one draft invoice
--
-- It runs in a single transaction: any error rolls everything back. It refuses to run
-- twice (it checks for customer CUST-001). Vouchers can't be deleted, only voided, so
-- load this into a demo/staging project rather than one holding real books.
-- =============================================================================
do $seed$
declare
  m        jsonb;            -- chart-of-accounts code -> id
  v_admin  uuid;
  gl_mz    uuid; gl_hbl uuid;
  cust     uuid[] := '{}';
  vend     uuid[] := '{}';   -- 1 packaging, 2 stationery, 3 freight, 4 landlord, 5 IT, 6 raw material
  v_id     uuid; v_inv uuid; v_c uuid;
  v_terms  int;
  mo int; k int; d1 date; d_end date; v_date date;
  v_amt numeric; v_bal numeric; v_out numeric; v_in numeric; v_goods numeric;
  v_lines  jsonb;
  v_invs   jsonb := '[]';
  r        record;
  v_seq    int := 0;
  v_chq    int := 100450;
  v_cut    constant date := date '2026-11-30';
begin
  select id into v_admin from public.profiles where role = 'admin' order by created_at limit 1;
  if v_admin is null then
    raise exception 'Sign up in the app first: the demo data is posted as the first admin user';
  end if;
  if exists (select 1 from public.entities where entity_type = 'customer' and code = 'CUST-001') then
    raise notice 'Demo data is already loaded (customer CUST-001 exists); nothing to do';
    return;
  end if;

  -- Act as the admin for this transaction so can_write() passes and created_by is set.
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform setseed(0.2026);  -- repeatable amounts

  select jsonb_object_agg(code, id) into m from public.chart_of_accounts;

  -- ---------------------------------------------------------------------------
  -- Company profile and expense budgets (only fill what is still empty)
  -- ---------------------------------------------------------------------------
  update public.company_settings set
    address = coalesce(address, '45-B, Block 6, PECHS, Karachi'),
    phone   = coalesce(phone, '021-34521100'),
    email   = coalesce(email, 'accounts@abc-enterprise.example'),
    ntn     = coalesce(ntn, '1234567-8'),
    strn    = coalesce(strn, '17-00-1234-567-89')
  where id = 1;

  update public.expense_heads h set monthly_budget = v.budget
  from (values ('5010', 650000), ('6010', 330000), ('6020', 120000), ('6030', 60000), ('6040', 20000),
               ('6050', 30000), ('6060', 20000), ('6070', 25000), ('6510', 80000), ('6520', 20000),
               ('6530', 40000), ('7010', 5000), ('7020', 15000), ('7510', 8000)) v(code, budget)
  join public.chart_of_accounts a on a.code = v.code
  where h.account_id = a.id and h.monthly_budget is null;

  -- ---------------------------------------------------------------------------
  -- Banks, customers, vendors (opening balances dated 1 Jan 2026)
  -- ---------------------------------------------------------------------------
  v_id := public.create_bank_account(
    'Meezan Bank', 'ABC Enterprise', '0101-0103456789', 'PK36MEZN0001010103456789',
    'Shahrah-e-Faisal Branch, Karachi', 'MEZNPKKA', 'PKR', 2500000, date '2026-01-01');
  select control_account_id into gl_mz from public.entities where id = v_id;
  v_id := public.create_bank_account(
    'Habib Bank Limited', 'ABC Enterprise', '1234-79012345-03', 'PK24HABB0012347901234503',
    'I.I. Chundrigar Road Branch, Karachi', 'HABBPKKA', 'PKR', 1200000, date '2026-01-01');
  select control_account_id into gl_hbl from public.entities where id = v_id;

  cust := cust
    || public.create_party('customer', 'CUST-001', 'Al-Noor Textiles (Pvt) Ltd', 'Imran Siddiqui',
         'accounts@alnoor-textiles.example', '021-34567810', 'Plot 12, SITE Area, Karachi', '4123456-7',
         '17-00-4123-456-78', 30, 2500000, 350000, date '2026-01-01', 'Key account; monthly orders')
    || public.create_party('customer', 'CUST-002', 'Crescent Traders', 'Asad Mehmood',
         'asad@crescent-traders.example', '042-35761234', '18 Shah Alam Market, Lahore', '3345678-1',
         null, 15, 1000000, 0, date '2026-01-01', null)
    || public.create_party('customer', 'CUST-003', 'Indus Medical Distributors', 'Sana Qureshi',
         'finance@indusmed.example', '021-35831190', 'Suite 4, Clifton Centre, Karachi', '2290871-4',
         '17-00-2290-871-11', 45, 3000000, 520000, date '2026-01-01', 'Pays on 45-day cycle')
    || public.create_party('customer', 'CUST-004', 'Margalla Builders', 'Usman Raza',
         'usman@margallabuilders.example', '051-2287654', 'Blue Area, Islamabad', '5567123-9',
         null, 30, 1500000, 0, date '2026-01-01', null)
    || public.create_party('customer', 'CUST-005', 'Ravi Retail Mart', 'Hina Akhtar',
         'ap@ravimart.example', '042-37112233', 'Main Boulevard, Gulberg, Lahore', '6678234-2',
         '17-00-6678-234-02', 30, 2000000, 180000, date '2026-01-01', null)
    || public.create_party('customer', 'CUST-006', 'Karakoram Foods', 'Bilal Ahmed',
         'bilal@karakoramfoods.example', '0582-456789', 'Jutial, Gilgit', null,
         null, 7, 500000, 0, date '2026-01-01', 'Short credit terms');

  vend := vend
    || public.create_party('vendor', 'VEND-001', 'Gulshan Paper & Packaging', 'Kamran Ali',
         'sales@gulshanpack.example', '021-36654321', 'Korangi Industrial Area, Karachi', '7781234-5',
         '17-00-7781-234-55', 30, null, 240000, date '2026-01-01', null)
    || public.create_party('vendor', 'VEND-002', 'Metro Office Supplies', 'Farah Naz',
         'orders@metro-office.example', '021-34320011', 'Saddar, Karachi', null,
         null, 15, null, 0, date '2026-01-01', null)
    || public.create_party('vendor', 'VEND-003', 'Bilal Logistics', 'Bilal Hussain',
         'billing@bilal-logistics.example', '021-32415566', 'West Wharf, Karachi', '8812345-0',
         null, 15, null, 85000, date '2026-01-01', 'Freight outward')
    || public.create_party('vendor', 'VEND-004', 'Faisal Properties', 'Faisal Karim',
         'rent@faisalproperties.example', '021-34520099', 'PECHS, Karachi', '9923456-1',
         null, 0, null, 0, date '2026-01-01', 'Office landlord; rent due on the 1st, 15% WHT deducted')
    || public.create_party('vendor', 'VEND-005', 'TechServe IT Solutions', 'Ali Zafar',
         'support@techserve.example', '021-35310077', 'Shahrah-e-Faisal, Karachi', '1034567-3',
         '17-00-1034-567-33', 30, null, 0, date '2026-01-01', 'IT maintenance contract')
    || public.create_party('vendor', 'VEND-006', 'Shaheen Raw Materials', 'Nadeem Shaheen',
         'accounts@shaheenraw.example', '041-8723344', 'Small Industrial Estate, Faisalabad', '1145678-6',
         '17-00-1145-678-66', 45, null, 410000, date '2026-01-01', 'Main yarn & fabric supplier');

  -- Opening position not covered by the party/bank opening balances.
  perform public.post_voucher('JV', date '2026-01-01', jsonb_build_array(
    jsonb_build_object('account_id', m -> '1010', 'debit', 150000, 'narration', 'Cash in hand'),
    jsonb_build_object('account_id', m -> '1510', 'debit', 2400000, 'narration', 'Machinery, furniture & vehicles'),
    jsonb_build_object('account_id', m -> '1300', 'debit', 600000, 'narration', 'Stock on hand'),
    jsonb_build_object('account_id', m -> '3010', 'credit', 3150000, 'narration', 'Owner''s capital')),
    null, null, 'Opening position as at 1 Jan 2026');

  -- ---------------------------------------------------------------------------
  -- Monthly activity, Jan–Nov 2026. Within each voucher type, entries are posted in
  -- date order so the gapless numbers follow the calendar.
  -- ---------------------------------------------------------------------------
  for mo in 1 .. 11 loop
    d1 := make_date(2026, mo, 1);
    d_end := least((d1 + interval '1 month - 1 day')::date, v_cut);

    -- ---- SI: 2–3 sales invoices on the 4th, 12th, 20th ----------------------
    for k in 1 .. (2 + mo % 2) loop
      v_seq := v_seq + 1;
      v_c := cust[1 + (mo * 3 + k) % 6];
      v_date := d1 + (3 + (k - 1) * 8);
      select payment_terms_days into v_terms from public.entities where id = v_c;
      insert into public.invoices (customer_id, invoice_date, due_date, notes)
      values (v_c, v_date, v_date + v_terms, 'Customer PO-' || (7000 + v_seq))
      returning id into v_inv;
      insert into public.invoice_lines (invoice_id, line_no, description, revenue_account_id,
                                        quantity, unit_price, discount_pct, tax_rate)
      values (v_inv, 1,
              (array['Cotton yarn 30s (bags)', 'Packaging cartons, 5-ply', 'Industrial fabric rolls',
                     'Polyester blend yarn (bags)'])[1 + v_seq % 4],
              (m ->> '4010')::uuid, 20 + floor(random() * 60),
              round((4000 + random() * 5000) * (1 + mo * 0.03) / 10) * 10,
              case when v_seq % 4 = 0 then 5 else 0 end, 18);
      if random() > 0.35 then
        insert into public.invoice_lines (invoice_id, line_no, description, revenue_account_id,
                                          quantity, unit_price, discount_pct, tax_rate)
        values (v_inv, 2, 'Delivery, installation & support', (m ->> '4020')::uuid, 1,
                round((30000 + random() * 60000) / 100) * 100, 0, 16);
      end if;
      perform public.issue_invoice(v_inv);
      v_invs := v_invs || jsonb_build_object('id', v_inv, 'cust', v_c, 'date', v_date, 'n', v_seq,
                                             'total', (select total from public.invoices where id = v_inv));
    end loop;

    select coalesce(sum(il.gross_amount - il.discount_amount), 0) into v_goods
    from public.invoice_lines il join public.invoices i on i.id = il.invoice_id
    where i.invoice_date between d1 and d_end and il.revenue_account_id = (m ->> '4010')::uuid;

    -- ---- JV: rent accrual (1st), cash funding (3rd), purchases (5th),
    --          stationery (8th), IT maintenance (10th, even months) -----------
    perform public.post_voucher('JV', d1, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6020', 'debit', 120000),
      jsonb_build_object('account_id', m -> '2010', 'credit', 120000, 'entity_id', vend[4])),
      null, null, 'Office rent for ' || to_char(d1, 'Mon YYYY'));

    perform public.post_voucher('JV', d1 + 2, jsonb_build_array(
      jsonb_build_object('account_id', m -> '1010', 'debit', 95000, 'narration', 'Cash withdrawn'),
      jsonb_build_object('account_id', m -> '1020', 'debit', 25000, 'narration', 'Petty cash imprest'),
      jsonb_build_object('account_id', gl_mz, 'credit', 120000)),
      null, null, 'Cash withdrawal from Meezan Bank, cheque ' || (200100 + mo));

    v_amt := round(v_goods * 0.42 / 1000) * 1000;
    if v_amt > 0 then
      perform public.post_voucher('JV', d1 + 4, jsonb_build_array(
        jsonb_build_object('account_id', m -> '5010', 'debit', v_amt, 'narration', 'Yarn & fabric'),
        jsonb_build_object('account_id', m -> '1450', 'debit', round(v_amt * 0.18), 'narration', 'Input tax 18%'),
        jsonb_build_object('account_id', m -> '2010', 'credit', v_amt + round(v_amt * 0.18), 'entity_id', vend[6])),
        null, null, 'Credit purchase, Shaheen Raw Materials bill SRM-' || (3100 + mo));
    end if;

    v_amt := round((40000 + random() * 40000) / 100) * 100;
    perform public.post_voucher('JV', d1 + 4, jsonb_build_array(
      jsonb_build_object('account_id', m -> '5010', 'debit', v_amt, 'narration', 'Packaging material'),
      jsonb_build_object('account_id', m -> '1450', 'debit', round(v_amt * 0.18), 'narration', 'Input tax 18%'),
      jsonb_build_object('account_id', m -> '2010', 'credit', v_amt + round(v_amt * 0.18), 'entity_id', vend[1])),
      null, null, 'Credit purchase, Gulshan Packaging bill GP-' || (880 + mo));

    v_amt := round((8000 + random() * 12000) / 10) * 10;
    perform public.post_voucher('JV', d1 + 7, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6040', 'debit', v_amt),
      jsonb_build_object('account_id', m -> '2010', 'credit', v_amt, 'entity_id', vend[2])),
      null, null, 'Stationery & toner, Metro Office Supplies');

    if mo % 2 = 0 then
      v_amt := round((15000 + random() * 20000) / 100) * 100;
      perform public.post_voucher('JV', d1 + 9, jsonb_build_array(
        jsonb_build_object('account_id', m -> '6050', 'debit', v_amt),
        jsonb_build_object('account_id', m -> '2010', 'credit', v_amt, 'entity_id', vend[5])),
        null, null, 'IT maintenance, ' || to_char(d1, 'Mon YYYY'));
    end if;

    -- ---- CPV: utilities (12th), petty expenses (15th), drawings (June),
    --          and in October a duplicate entry that is then voided -----------
    perform public.post_voucher('CPV', d1 + 11, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6030', 'debit', round(28000 + random() * 17000), 'narration', 'Electricity bill'),
      jsonb_build_object('account_id', m -> '6030', 'debit', round(4000 + random() * 4000), 'narration', 'Gas bill'),
      jsonb_build_object('account_id', m -> '6030', 'debit', 6500, 'narration', 'Internet & phone')),
      (m ->> '1010')::uuid, null, 'Utility bills, ' || to_char(d1, 'Mon YYYY'), 'cash');

    perform public.post_voucher('CPV', d1 + 14, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6520', 'debit', round(8000 + random() * 10000), 'narration', 'Local conveyance & fuel'),
      jsonb_build_object('account_id', m -> '7510', 'debit', round(2000 + random() * 4000), 'narration', 'Tea, refreshments & sundries')),
      (m ->> '1020')::uuid, null, 'Petty cash expenses', 'cash');

    if mo = 6 then
      perform public.post_voucher('CPV', d1 + 15, jsonb_build_array(
        jsonb_build_object('account_id', m -> '3020', 'debit', 50000)),
        (m ->> '1010')::uuid, null, 'Owner''s drawings', 'cash');
    end if;

    if mo = 10 then
      v_id := public.post_voucher('CPV', d1 + 15, jsonb_build_array(
        jsonb_build_object('account_id', m -> '6030', 'debit', 36500, 'narration', 'Electricity bill')),
        (m ->> '1010')::uuid, null, 'Utility bills, Oct 2026', 'cash');
      perform public.void_voucher(v_id, 'Duplicate of the utility bills voucher posted on 12 Oct');
    end if;

    -- ---- CRV: scrap sales (May, October) ------------------------------------
    if mo in (5, 10) then
      perform public.post_voucher('CRV', d1 + 16, jsonb_build_array(
        jsonb_build_object('account_id', m -> '4900', 'credit', round((15000 + random() * 15000) / 100) * 100)),
        (m ->> '1010')::uuid, null, 'Sale of scrap & waste yarn', 'cash');
    end if;

    -- ---- BRV: Jan opening-balance collections and loan; then invoice receipts --
    if mo = 1 then
      perform public.post_voucher('BRV', date '2026-01-20', jsonb_build_array(
        jsonb_build_object('account_id', m -> '1200', 'credit', 350000)),
        gl_mz, cust[1], 'Opening balance settled', 'cheque', '558812', date '2026-01-19');
      perform public.post_voucher('BRV', date '2026-01-25', jsonb_build_array(
        jsonb_build_object('account_id', m -> '2510', 'credit', 1000000, 'narration', 'Running finance facility')),
        gl_hbl, null, 'Running finance facility disbursed by HBL', 'online_transfer', 'RF-2026-0142', date '2026-01-25');
      perform public.post_voucher('BRV', date '2026-01-28', jsonb_build_array(
        jsonb_build_object('account_id', m -> '1200', 'credit', 300000)),
        gl_hbl, cust[3], 'Part payment of opening balance', 'online_transfer', 'IBFT-260128', date '2026-01-28');
    end if;
    if mo = 2 then
      perform public.post_voucher('BRV', date '2026-02-02', jsonb_build_array(
        jsonb_build_object('account_id', m -> '1200', 'credit', 180000)),
        gl_mz, cust[5], 'Opening balance settled', 'cheque', '771045', date '2026-02-01');
    end if;

    -- Invoice n pays by pattern n % 5:  0 never (goes overdue), 1 half after 30 days and
    -- the rest after 85, otherwise in full 25–39 days after the invoice date.
    for r in
      select (e ->> 'id')::uuid as id, (e ->> 'cust')::uuid as cust, (e ->> 'n')::int as n,
             i.invoice_no, x.rd, x.amt
      from jsonb_array_elements(v_invs) e
      join public.invoices i on i.id = (e ->> 'id')::uuid
      cross join lateral (
        select (e ->> 'date')::date + 30 as rd, round((e ->> 'total')::numeric * 0.5) as amt
        where (e ->> 'n')::int % 5 = 1
        union all
        select (e ->> 'date')::date + 85, (e ->> 'total')::numeric - round((e ->> 'total')::numeric * 0.5)
        where (e ->> 'n')::int % 5 = 1
        union all
        select (e ->> 'date')::date + 25 + ((e ->> 'n')::int % 3) * 7, (e ->> 'total')::numeric
        where (e ->> 'n')::int % 5 in (2, 3, 4)
      ) x
      where x.rd between d1 and d_end
      order by x.rd, n
    loop
      perform public.post_voucher('BRV', r.rd, jsonb_build_array(
        jsonb_build_object('account_id', m -> '1200', 'credit', r.amt, 'narration', 'Against ' || r.invoice_no)),
        case when r.n % 3 = 0 then gl_hbl else gl_mz end, r.cust, 'Receipt against ' || r.invoice_no,
        case when r.n % 3 = 0 then 'cheque' else 'online_transfer' end::public.instrument_type,
        case when r.n % 3 = 0 then (600200 + r.n)::text else 'IBFT-' || to_char(r.rd, 'YYMMDD') || '-' || r.n end,
        r.rd, jsonb_build_array(jsonb_build_object('invoice_id', r.id, 'amount', r.amt)));
    end loop;

    -- ---- BPV, in date order ---------------------------------------------------
    -- 4th: rent to landlord, 15% income-tax withheld
    perform public.post_voucher('BPV', d1 + 3, jsonb_build_array(
      jsonb_build_object('account_id', m -> '2010', 'debit', 120000, 'entity_id', vend[4]),
      jsonb_build_object('account_id', m -> '2300', 'credit', 18000, 'narration', 'WHT on rent @15%')),
      gl_mz, vend[4], 'Rent for ' || to_char(d1, 'Mon YYYY') || ' less WHT', 'cheque', (v_chq + mo * 10)::text, d1 + 3);

    -- 15th (quarterly): deposit withholding tax
    if mo in (3, 6, 9) then
      select balance into v_bal from public.account_balances where code = '2300';
      if v_bal > 0 then
        perform public.post_voucher('BPV', d1 + 14, jsonb_build_array(
          jsonb_build_object('account_id', m -> '2300', 'debit', v_bal)),
          gl_hbl, null, 'Withholding tax deposited (CPR)', 'online_transfer', 'CPR-' || to_char(d1, 'YYMM'), d1 + 14);
      end if;
    end if;

    -- 18th: sales-tax return for last month (output tax less input tax)
    select coalesce(sum(credit - debit) filter (where account_id = (m ->> '2200')::uuid), 0),
           coalesce(sum(debit - credit) filter (where account_id = (m ->> '1450')::uuid), 0)
      into v_out, v_in
    from public.posted_lines where voucher_date < d1;
    if v_out > v_in then
      v_lines := jsonb_build_array(jsonb_build_object('account_id', m -> '2200', 'debit', v_out, 'narration', 'Output tax'));
      if v_in > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_id', m -> '1450', 'credit', v_in, 'narration', 'Input tax adjusted'));
      end if;
      perform public.post_voucher('BPV', d1 + 17, v_lines, gl_hbl, null,
        'Sales tax return, ' || to_char(d1 - 1, 'Mon YYYY'), 'online_transfer', 'STR-' || to_char(d1 - 1, 'YYMM'), d1 + 17);
    end if;

    -- 20th: pay suppliers ~75% of what is outstanding (landlord is paid separately)
    for k in 1 .. 6 loop
      continue when k = 4;
      select balance into v_bal from public.entity_balances where id = vend[k];
      v_amt := round(v_bal * 0.75 / 1000) * 1000;
      if v_amt > 0 then
        v_chq := v_chq + 1;
        perform public.post_voucher('BPV', d1 + 19, jsonb_build_array(
          jsonb_build_object('account_id', m -> '2010', 'debit', v_amt, 'entity_id', vend[k])),
          case when k in (1, 6) then gl_mz else gl_hbl end, vend[k], 'Payment on account', 'cheque',
          v_chq::text, d1 + 19);
      end if;
    end loop;

    -- 22nd: marketing campaigns; 23rd: annual audit fee (September)
    if mo in (3, 6, 9, 11) then
      perform public.post_voucher('BPV', d1 + 21, jsonb_build_array(
        jsonb_build_object('account_id', m -> '6510', 'debit', round((60000 + random() * 90000) / 1000) * 1000)),
        gl_mz, null, case when mo = 9 then 'Textile expo stall & brochures' else 'Digital marketing campaign' end,
        'online_transfer', 'MKT-' || to_char(d1, 'YYMM'), d1 + 21);
    end if;
    if mo = 9 then
      perform public.post_voucher('BPV', d1 + 22, jsonb_build_array(
        jsonb_build_object('account_id', m -> '6060', 'debit', 180000, 'narration', 'Statutory audit FY 2025-26')),
        gl_hbl, null, 'Audit fee', 'pay_order', 'PO-448812', d1 + 22);
    end if;

    -- 25th: freight bill (JV, accrued to Bilal Logistics)
    v_amt := round((20000 + random() * 20000) / 100) * 100;
    perform public.post_voucher('JV', d1 + 24, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6530', 'debit', v_amt),
      jsonb_build_object('account_id', m -> '2010', 'credit', v_amt, 'entity_id', vend[3])),
      null, null, 'Freight outward, ' || to_char(d1, 'Mon YYYY'));

    -- 27th: bank charges on both accounts; quarterly loan markup + principal
    perform public.post_voucher('BPV', d1 + 26, jsonb_build_array(
      jsonb_build_object('account_id', m -> '7010', 'debit', round(800 + random() * 1700))),
      gl_mz, null, 'Bank charges & SMS alerts', 'other', null, d1 + 26);
    perform public.post_voucher('BPV', d1 + 26, jsonb_build_array(
      jsonb_build_object('account_id', m -> '7010', 'debit', round(800 + random() * 1700))),
      gl_hbl, null, 'Bank charges & SMS alerts', 'other', null, d1 + 26);
    if mo in (4, 7, 10) then
      perform public.post_voucher('BPV', d1 + 26, jsonb_build_array(
        jsonb_build_object('account_id', m -> '7020', 'debit', 32500, 'narration', 'Markup for the quarter'),
        jsonb_build_object('account_id', m -> '2510', 'debit', 125000, 'narration', 'Principal repayment')),
        gl_hbl, null, 'Running finance: quarterly markup & principal', 'online_transfer',
        'RF-' || to_char(d1, 'YYMM'), d1 + 26);
    end if;

    -- Month end: salaries (raise from July) and depreciation
    perform public.post_voucher('BPV', d_end, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6010', 'debit', case when mo >= 7 then 320000 else 295000 end)),
      gl_mz, null, 'Staff salaries, ' || to_char(d1, 'Mon YYYY'), 'online_transfer', 'SAL-' || to_char(d1, 'YYMM'), d_end);
    perform public.post_voucher('JV', d_end, jsonb_build_array(
      jsonb_build_object('account_id', m -> '6070', 'debit', 22500),
      jsonb_build_object('account_id', m -> '1590', 'credit', 22500)),
      null, null, 'Depreciation, ' || to_char(d1, 'Mon YYYY'));
  end loop;

  -- One draft invoice left unissued, to show the draft → issue flow.
  insert into public.invoices (customer_id, invoice_date, due_date, notes)
  values (cust[2], v_cut, v_cut + 15, 'Quotation accepted; issue on dispatch')
  returning id into v_inv;
  insert into public.invoice_lines (invoice_id, line_no, description, revenue_account_id,
                                    quantity, unit_price, discount_pct, tax_rate)
  values (v_inv, 1, 'Industrial fabric rolls', (m ->> '4010')::uuid, 40, 8250, 2.5, 18),
         (v_inv, 2, 'Delivery, installation & support', (m ->> '4020')::uuid, 1, 45000, 0, 16);

  raise notice 'Demo data loaded: % invoices issued', v_seq;
end
$seed$;
