-- Ensure Square payment/tender IDs are idempotent at the database level.
-- Safe & idempotent on existing live data (even before the repair script runs):
--   1) Normalizes provider_name to lowercase and blank provider_intent_id to NULL.
--   2) Rewrites legacy shared order-ID keys that carry a distinct Square payment ID
--      in reference_code (length >= 12) into canonical `sq-pay:<reference_code>` keys.
--   3) Clears provider_intent_id to NULL on any remaining colliding rows (e.g. short
--      receipt codes like 3niy/PXKL or duplicate voided rows) without deleting data.
--   4) Creates a case-insensitive unique partial index on
--      (lower(provider_name), provider_intent_id) WHERE provider_intent_id IS NOT NULL.

-- 1) Normalize provider_name casing and blank provider_intent_id values
update public.payments
set provider_name = lower(trim(provider_name))
where provider_name is not null
  and provider_name <> lower(trim(provider_name));

update public.payments
set provider_intent_id = null
where provider_intent_id is not null
  and trim(provider_intent_id) = '';

-- 2) Repair shared legacy keys when each row has a unique Square payment ID in reference_code
with shared_groups as (
  select
    coalesce(lower(provider_name), '') as norm_provider,
    provider_intent_id
  from public.payments
  where provider_intent_id is not null
  group by coalesce(lower(provider_name), ''), provider_intent_id
  having count(*) > 1
),
unique_long_refs as (
  select trim(reference_code) as clean_ref
  from public.payments
  where reference_code is not null
    and length(trim(reference_code)) >= 12
  group by trim(reference_code)
  having count(*) = 1
),
candidates as (
  select
    p.id,
    'sq-pay:' || trim(p.reference_code) as next_key,
    coalesce(lower(trim(p.provider_name)), 'square') as next_provider
  from public.payments p
  join shared_groups sg
    on coalesce(lower(p.provider_name), '') = sg.norm_provider
   and p.provider_intent_id = sg.provider_intent_id
  join unique_long_refs ulr
    on trim(p.reference_code) = ulr.clean_ref
  where not exists (
    select 1
    from public.payments existing
    where existing.id <> p.id
      and coalesce(lower(existing.provider_name), '') = coalesce(lower(trim(p.provider_name)), 'square')
      and existing.provider_intent_id = ('sq-pay:' || trim(p.reference_code))
  )
)
update public.payments p
set
  provider_name = c.next_provider,
  provider_intent_id = c.next_key
from candidates c
where p.id = c.id;

-- 3) Clear provider_intent_id on any remaining colliding rows (e.g. short receipt codes
--    or voided duplicates) so the unique index can be created cleanly without data loss.
--    First clear voided rows that collide with another row on the same key.
with still_shared as (
  select
    lower(provider_name) as norm_provider,
    provider_intent_id
  from public.payments
  where provider_intent_id is not null
  group by lower(provider_name), provider_intent_id
  having count(*) > 1
)
update public.payments p
set provider_intent_id = null
from still_shared ss
where lower(p.provider_name) is not distinct from ss.norm_provider
  and p.provider_intent_id = ss.provider_intent_id
  and p.status = 'voided';

-- Then if any non-void rows still collide (e.g. Bethany short receipt codes), null
-- their provider_intent_id so the repair script can inspect/fill verified keys safely.
with still_shared_non_void as (
  select
    lower(provider_name) as norm_provider,
    provider_intent_id
  from public.payments
  where provider_intent_id is not null
  group by lower(provider_name), provider_intent_id
  having count(*) > 1
)
update public.payments p
set provider_intent_id = null
from still_shared_non_void ss
where lower(p.provider_name) is not distinct from ss.norm_provider
  and p.provider_intent_id = ss.provider_intent_id;

-- 4) Create the case-insensitive unique partial index
drop index if exists public.payments_provider_intent_unique_idx;

create unique index if not exists payments_provider_intent_unique_idx
  on public.payments (lower(provider_name), provider_intent_id)
  where provider_intent_id is not null;
