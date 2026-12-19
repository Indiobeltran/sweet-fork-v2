-- order_change_log: "Update details" assistant on inquiry and order cards (PR C).
-- One row per request. `writes` holds every column the change touches with its
-- before and after value, so Undo writes the before values back.
-- Written only by server actions using the service role; admins can read.

create table public.order_change_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  requested_by uuid references public.profiles (id) on delete set null,
  entity_type text not null check (entity_type in ('inquiry', 'order')),
  entity_id uuid not null,
  request_text text not null check (length(request_text) <= 4000),
  request_via text check (request_via in ('typed', 'dictation', 'mic')),
  summary text,
  changes jsonb not null default '[]'::jsonb,
  writes jsonb not null default '[]'::jsonb,
  confirm_reasons text[] not null default '{}',
  status text not null default 'proposed'
    check (status in ('proposed', 'approved', 'applied', 'rejected', 'rolled_back', 'failed')),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  applied_at timestamptz,
  rolled_back_at timestamptz,
  rolled_back_by uuid references public.profiles (id) on delete set null,
  model text,
  input_tokens integer,
  output_tokens integer,
  is_test boolean not null default false,
  forky_notified_at timestamptz
);

create index order_change_log_created_idx on public.order_change_log (created_at desc);
create index order_change_log_entity_idx on public.order_change_log (entity_type, entity_id, created_at desc);

create trigger set_order_change_log_updated_at
  before update on public.order_change_log
  for each row execute function public.set_updated_at();

alter table public.order_change_log enable row level security;

create policy order_change_log_select_admin on public.order_change_log
  for select to authenticated using (coalesce(public.is_admin(), false));

revoke all on public.order_change_log from anon;
revoke insert, update, delete, truncate on public.order_change_log from authenticated;
