-- Allow multiple orders per inquiry (e.g. tasting + rental + main wedding cake)
-- Keep at most one active main order per inquiry, and add tasting/auxiliary credit linkage.

do $$
begin
  create type public.order_kind as enum ('main', 'tasting', 'rental', 'other');
exception
  when duplicate_object then null;
end
$$;

alter table public.orders
  add column if not exists order_kind public.order_kind not null default 'main';

alter table public.orders
  add column if not exists credit_toward_order_id uuid references public.orders (id) on delete set null;

alter table public.orders
  add column if not exists credit_amount numeric(12,2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_credit_amount_nonnegative'
  ) then
    alter table public.orders
      add constraint orders_credit_amount_nonnegative check (credit_amount >= 0);
  end if;
end
$$;

-- Safe, idempotent backfill: ensure all pre-existing orders are explicitly 'main'
update public.orders
set order_kind = 'main'
where order_kind is null;

-- Drop legacy 1:1 unique constraint on orders.inquiry_id so an inquiry can have tasting/rental/other orders
alter table public.orders
  drop constraint if exists orders_inquiry_id_key;

-- Enforce at most one non-cancelled main order per inquiry
create unique index if not exists orders_one_main_per_inquiry_idx
  on public.orders (inquiry_id)
  where inquiry_id is not null and order_kind = 'main' and status <> 'cancelled';

create index if not exists idx_orders_credit_toward_order_id
  on public.orders (credit_toward_order_id)
  where credit_toward_order_id is not null;
