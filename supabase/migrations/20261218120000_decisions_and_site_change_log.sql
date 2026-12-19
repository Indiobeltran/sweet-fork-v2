-- Decisions tab (Forky questions + Melissa's corrections) and the site change log
-- used by the "Change my site" assistant.
--
-- Additive only: new types, tables, functions, and policies. No existing table,
-- row, policy, or grant is changed. Review before applying; Brandon applies it.
--
-- Writes never come from the browser directly:
--   - signed-in admins answer, undo, and report through SECURITY DEFINER functions
--     that check public.is_admin();
--   - Forky writes through server-only internal API routes that use the service role.
--
-- is_admin() returns NULL (not false) for a signed-in user with no role, and
-- "if not NULL" does not raise, so every check below uses coalesce(..., false).

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.decision_status as enum ('open', 'answered', 'expired', 'canceled');
create type public.decision_kind as enum ('question', 'correction');

-- ---------------------------------------------------------------------------
-- decisions
-- ---------------------------------------------------------------------------

create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  kind public.decision_kind not null default 'question',
  source text not null default 'forky'
    check (source in ('digest', 'forky', 'admin')),
  is_test boolean not null default false,
  digest_date date,
  digest_number smallint,

  inquiry_id uuid references public.inquiries (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,

  title text not null check (length(title) between 1 and 200),
  question text not null check (length(question) between 1 and 500),
  context text check (context is null or length(context) <= 1000),
  urgency text not null default 'week' check (urgency in ('today', 'week', 'tidy')),
  event_date date,

  -- [{ "letter": "A", "label": "I sent the quote" }, ...]
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  allow_note boolean not null default true,

  status public.decision_status not null default 'open',
  answer_letter text,
  answer_label text,
  answer_note text,
  answered_at timestamptz,
  answered_by uuid references public.profiles (id) on delete set null,
  -- app = in the admin app, email_link = button in Forky's email,
  -- email = mailto quick reply recorded by Forky through the internal API.
  answered_via text check (answered_via in ('app', 'email_link', 'email')),

  -- The internal API sets the decided rule (earlier of end of event day in
  -- Mountain Time or 5 days). This default only covers direct inserts.
  expires_at timestamptz not null default (now() + interval '5 days'),
  created_by text not null default 'forky' check (length(created_by) <= 80),
  dedupe_key text unique check (dedupe_key is null or length(dedupe_key) <= 200),

  forky_notified_at timestamptz,
  processed_at timestamptz,

  constraint decisions_answer_shape check (
    status <> 'answered'
    or answer_letter is not null
    or coalesce(length(trim(answer_note)), 0) > 0
  ),
  constraint decisions_note_len check (answer_note is null or length(answer_note) <= 1000)
);

create index decisions_status_idx on public.decisions (status, expires_at);
create index decisions_inquiry_idx on public.decisions (inquiry_id);
create index decisions_order_idx on public.decisions (order_id);
create index decisions_unprocessed_idx on public.decisions (status, processed_at);

create trigger set_decisions_updated_at
  before update on public.decisions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- decision_events: every create, answer, change, undo, expiry, and processing.
-- The event id is the idempotency key sent to Forky in webhooks.
-- ---------------------------------------------------------------------------

create table public.decision_events (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions (id) on delete cascade,
  event text not null
    check (event in ('created', 'answered', 'changed', 'undone', 'expired', 'canceled', 'processed')),
  answer_letter text,
  answer_note text,
  actor uuid references public.profiles (id) on delete set null,
  via text,
  created_at timestamptz not null default now()
);

create index decision_events_decision_idx on public.decision_events (decision_id, created_at);

create or replace function public.log_decision_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.decision_events (decision_id, event, answer_letter, answer_note, via)
  values (new.id, 'created', new.answer_letter, new.answer_note, new.source);
  return new;
end;
$$;

create trigger log_decisions_created
  after insert on public.decisions
  for each row execute function public.log_decision_created();

-- ---------------------------------------------------------------------------
-- Row level security: admins may read; nobody writes directly from a browser.
-- ---------------------------------------------------------------------------

alter table public.decisions enable row level security;
alter table public.decision_events enable row level security;

create policy decisions_select_admin on public.decisions
  for select to authenticated using (public.is_admin());

create policy decision_events_select_admin on public.decision_events
  for select to authenticated using (public.is_admin());

revoke all on public.decisions from anon;
revoke all on public.decision_events from anon;
revoke insert, update, delete, truncate on public.decisions from authenticated;
revoke insert, update, delete, truncate on public.decision_events from authenticated;

-- ---------------------------------------------------------------------------
-- Shared answer logic (service role only). answer_decision() wraps it for
-- signed-in admins; the internal API calls it for mailto replies.
-- Returns { "decision": <row>, "event_id": <uuid>, "event": <text> }.
-- ---------------------------------------------------------------------------

create or replace function public.record_decision_answer(
  p_id uuid,
  p_letter text,
  p_note text,
  p_via text,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.decisions;
  v_letter text := nullif(upper(trim(coalesce(p_letter, ''))), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_label text;
  v_event text;
  v_event_id uuid;
begin
  if p_via is null or p_via not in ('app', 'email_link', 'email') then
    raise exception 'invalid via';
  end if;

  select * into d from public.decisions where id = p_id for update;
  if not found then
    raise exception 'not found';
  end if;

  if d.kind <> 'question' then
    raise exception 'not a question';
  end if;

  -- Past expiry, a question can no longer be answered or changed (decided rule).
  if d.status in ('expired', 'canceled') or d.expires_at < now() then
    raise exception 'closed';
  end if;

  if v_note is not null and length(v_note) > 1000 then
    raise exception 'note too long';
  end if;

  if v_letter is not null then
    select o->>'label' into v_label
      from jsonb_array_elements(d.options) o
     where upper(o->>'letter') = v_letter;
    if v_label is null then
      raise exception 'unknown option';
    end if;
  elsif v_note is null then
    raise exception 'answer required';
  elsif not d.allow_note then
    raise exception 'answer required';
  end if;

  -- Same answer again (double tap, retried request): no new event, no new webhook.
  if d.status = 'answered'
     and d.answer_letter is not distinct from v_letter
     and d.answer_note is not distinct from v_note then
    select id, event into v_event_id, v_event
      from public.decision_events
     where decision_id = p_id and event in ('answered', 'changed')
     order by created_at desc
     limit 1;
    return jsonb_build_object('decision', to_jsonb(d), 'event_id', v_event_id, 'event', v_event, 'duplicate', true);
  end if;

  v_event := case when d.status = 'answered' then 'changed' else 'answered' end;

  update public.decisions set
    status = 'answered',
    answer_letter = v_letter,
    answer_label = v_label,
    answer_note = v_note,
    answered_at = now(),
    answered_by = p_actor,
    answered_via = p_via,
    forky_notified_at = null,
    processed_at = null
  where id = p_id
  returning * into d;

  insert into public.decision_events (decision_id, event, answer_letter, answer_note, actor, via)
  values (p_id, v_event, d.answer_letter, d.answer_note, p_actor, p_via)
  returning id into v_event_id;

  return jsonb_build_object('decision', to_jsonb(d), 'event_id', v_event_id, 'event', v_event, 'duplicate', false);
end;
$$;

create or replace function public.answer_decision(
  p_id uuid,
  p_letter text,
  p_note text,
  p_via text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'not allowed';
  end if;

  if p_via not in ('app', 'email_link') then
    raise exception 'invalid via';
  end if;

  return public.record_decision_answer(p_id, p_letter, p_note, p_via, auth.uid());
end;
$$;

-- Undo: the UI offers it for about 8 seconds; the server allows 60 seconds.
create or replace function public.undo_decision(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.decisions;
  v_event_id uuid;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'not allowed';
  end if;

  update public.decisions set
    status = 'open',
    answer_letter = null,
    answer_label = null,
    answer_note = null,
    answered_at = null,
    answered_by = null,
    answered_via = null,
    forky_notified_at = null,
    processed_at = null
  where id = p_id
    and kind = 'question'
    and status = 'answered'
    and answered_at > now() - interval '60 seconds'
  returning * into d;

  if not found then
    raise exception 'cannot undo';
  end if;

  insert into public.decision_events (decision_id, event, actor, via)
  values (p_id, 'undone', auth.uid(), 'app')
  returning id into v_event_id;

  return jsonb_build_object('decision', to_jsonb(d), 'event_id', v_event_id, 'event', 'undone', 'duplicate', false);
end;
$$;

-- "Something's wrong here" on an inquiry or order. Changes nothing on the record.
create or replace function public.create_correction(
  p_inquiry_id uuid,
  p_order_id uuid,
  p_reason text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.decisions;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_name text;
  v_inquiry_id uuid := p_inquiry_id;
  v_event_id uuid;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'not allowed';
  end if;

  if p_inquiry_id is null and p_order_id is null then
    raise exception 'record required';
  end if;

  if v_reason is null and v_note is null then
    raise exception 'answer required';
  end if;

  if (v_reason is not null and length(v_reason) > 80) or (v_note is not null and length(v_note) > 1000) then
    raise exception 'too long';
  end if;

  if p_order_id is not null then
    select o.inquiry_id, c.full_name into v_inquiry_id, v_name
      from public.orders o
      left join public.customers c on c.id = o.customer_id
     where o.id = p_order_id;
    if not found then
      raise exception 'not found';
    end if;
    v_inquiry_id := coalesce(p_inquiry_id, v_inquiry_id);
  else
    select i.customer_name into v_name from public.inquiries i where i.id = p_inquiry_id;
    if not found then
      raise exception 'not found';
    end if;
  end if;

  insert into public.decisions (
    kind, source, inquiry_id, order_id, title, question, status,
    answer_note, answered_at, answered_by, answered_via, created_by, expires_at
  ) values (
    'correction', 'admin', v_inquiry_id, p_order_id,
    left(coalesce(v_name, case when p_order_id is not null then 'Order' else 'Inquiry' end), 200),
    coalesce(v_reason, 'Something''s wrong here'),
    'answered',
    coalesce(v_note, v_reason), now(), auth.uid(), 'app', 'admin', now() + interval '30 days'
  )
  returning * into d;

  select id into v_event_id from public.decision_events
   where decision_id = d.id and event = 'created' limit 1;

  return jsonb_build_object('decision', to_jsonb(d), 'event_id', v_event_id, 'event', 'correction.created', 'duplicate', false);
end;
$$;

-- Lazy expiry (no pg_cron). Called by server code before reading.
create or replace function public.expire_stale_decisions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  with expired as (
    update public.decisions
       set status = 'expired'
     where status = 'open' and expires_at < now()
    returning id
  ), logged as (
    insert into public.decision_events (decision_id, event, via)
    select id, 'expired', 'system' from expired
    returning 1
  )
  select count(*) into v_count from logged;

  return v_count;
end;
$$;

revoke all on function public.log_decision_created() from public, anon, authenticated;
revoke all on function public.record_decision_answer(uuid, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.expire_stale_decisions() from public, anon, authenticated;
revoke all on function public.answer_decision(uuid, text, text, text) from public, anon;
revoke all on function public.undo_decision(uuid) from public, anon;
revoke all on function public.create_correction(uuid, uuid, text, text) from public, anon;

grant execute on function public.record_decision_answer(uuid, text, text, text, uuid) to service_role;
grant execute on function public.expire_stale_decisions() to service_role;
grant execute on function public.answer_decision(uuid, text, text, text) to authenticated;
grant execute on function public.undo_decision(uuid) to authenticated;
grant execute on function public.create_correction(uuid, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- site_change_log: used by the "Change my site" assistant (PR B). Created here
-- so Forky's read-only endpoint exists from the start.
-- ---------------------------------------------------------------------------

create table public.site_change_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  requested_by uuid references public.profiles (id) on delete set null,
  request_text text not null check (length(request_text) <= 4000),
  request_via text check (request_via in ('typed', 'dictation', 'mic')),
  attachments jsonb not null default '[]'::jsonb,
  tier text not null check (tier in ('content', 'code')),
  summary text,
  changes jsonb not null default '[]'::jsonb,
  price_change boolean not null default false,
  status text not null default 'proposed'
    check (status in ('proposed', 'approved', 'published', 'rejected', 'rolled_back', 'failed',
                      'pr_open', 'preview_ready', 'awaiting_brandon')),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  published_at timestamptz,
  rolled_back_at timestamptz,
  rolled_back_by uuid references public.profiles (id) on delete set null,
  pr_number integer,
  pr_url text,
  preview_url text,
  model text,
  input_tokens integer,
  output_tokens integer,
  is_test boolean not null default false,
  forky_notified_at timestamptz
);

create index site_change_log_created_idx on public.site_change_log (created_at desc);

create trigger set_site_change_log_updated_at
  before update on public.site_change_log
  for each row execute function public.set_updated_at();

alter table public.site_change_log enable row level security;

create policy site_change_log_select_admin on public.site_change_log
  for select to authenticated using (public.is_admin());

revoke all on public.site_change_log from anon;
revoke insert, update, delete, truncate on public.site_change_log from authenticated;
