-- Ensure Square payment/tender IDs are idempotent at the database level
-- Safe & idempotent: only applies when both provider_name and provider_intent_id are present.

create unique index if not exists payments_provider_intent_unique_idx
  on public.payments (provider_name, provider_intent_id)
  where provider_name is not null and provider_intent_id is not null;
