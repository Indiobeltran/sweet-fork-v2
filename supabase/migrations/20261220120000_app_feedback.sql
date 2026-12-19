-- Feedback from Melissa to Brandon (/admin/feedback): bugs, annoyances, ideas,
-- questions, optionally shaped by the AI helper before she sends it.
--
-- Additive only: one new table, its trigger, and policies. No existing table,
-- row, policy, or grant is changed. Review before applying; Brandon applies it.
--
-- Same access shape as site_change_log: signed-in admins may read; nobody writes
-- from a browser. Server actions check requireAdmin() and write with the service role.

create table public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  submitted_by uuid references public.profiles (id) on delete set null,
  is_test boolean not null default false,
  source_path text check (source_path is null or (length(source_path) <= 200 and source_path like '/admin%')),

  category text not null check (category in ('bug', 'annoyance', 'idea', 'question')),
  title text not null check (length(title) between 1 and 120),
  raw_input text not null check (length(raw_input) between 1 and 4000),
  shaped_summary text check (shaped_summary is null or length(shaped_summary) <= 2000),
  -- ["Which order was it?", ...] at most two short questions from the helper.
  ai_followups jsonb not null default '[]'::jsonb check (jsonb_typeof(ai_followups) = 'array'),

  status text not null default 'open' check (status in ('open', 'in_progress', 'fixed', 'wont_fix')),
  brandon_note text check (brandon_note is null or length(brandon_note) <= 1000),
  resolved_at timestamptz
);

create index app_feedback_status_created_idx on public.app_feedback (status, created_at desc);

create trigger set_app_feedback_updated_at
  before update on public.app_feedback
  for each row execute function public.set_updated_at();

alter table public.app_feedback enable row level security;

create policy app_feedback_select_admin on public.app_feedback
  for select to authenticated using (public.is_admin());

revoke all on public.app_feedback from anon;
revoke insert, update, delete, truncate on public.app_feedback from authenticated;
