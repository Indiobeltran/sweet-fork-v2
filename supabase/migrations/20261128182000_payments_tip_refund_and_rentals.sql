-- Add Tip payment type, Venmo & Check payment methods, negative Refund amounts,
-- and rental tracking columns on orders.

alter type public.payment_type add value if not exists 'tip';
alter type public.payment_method add value if not exists 'venmo';
alter type public.payment_method add value if not exists 'check';

-- Drop old amount > 0 constraint FIRST so existing refund rows can be converted to negative amounts
alter table public.payments
  drop constraint if exists payments_amount_positive;

-- Safe, idempotent backfill: store existing refund amounts as negative values
update public.payments
set amount = -abs(amount)
where payment_type = 'refund' and amount > 0;

-- Enforce signed amounts: refunds are strictly negative, all other payment types strictly positive
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'payments_amount_signed_by_type'
  ) then
    alter table public.payments
      add constraint payments_amount_signed_by_type check (
        (payment_type = 'refund' and amount < 0)
        or (payment_type <> 'refund' and amount > 0)
      );
  end if;
end
$$;

-- Rental tracking fields on orders
alter table public.orders
  add column if not exists rental_item text;

alter table public.orders
  add column if not exists rental_deposit_amount numeric(12,2) not null default 0;

alter table public.orders
  add column if not exists rental_return_by date;

alter table public.orders
  add column if not exists rental_returned boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_rental_deposit_nonnegative'
  ) then
    alter table public.orders
      add constraint orders_rental_deposit_nonnegative check (rental_deposit_amount >= 0);
  end if;
end
$$;
