-- Explicit table privileges for signed-in users (newer Supabase projects no longer
-- grant them by default). RLS policies still decide which rows each user can see.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Re-apply the write restrictions from the finance schema: these tables change only
-- through security-definer functions.
revoke all on all tables in schema public from anon;
revoke insert, update, delete on public.vouchers, public.voucher_lines, public.voucher_sequences,
  public.invoice_allocations, public.audit_log from authenticated;
revoke insert, delete on public.entities, public.bank_details, public.expense_heads, public.company_settings from authenticated;

notify pgrst, 'reload schema';
