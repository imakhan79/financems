-- Off-balance sheet accounts (as in Odoo). Postgres can't use a new enum value in the transaction
-- that adds it, so this must run, and commit, on its own before the next migration.
alter type public.account_type add value if not exists 'off_balance';
